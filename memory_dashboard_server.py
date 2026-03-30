#!/usr/bin/env python3
from __future__ import annotations

import argparse
import datetime as dt
import getpass
import json
import mimetypes
import os
import pathlib
import re
import signal
import subprocess
import sys
import time
import tomllib
from collections import defaultdict
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import urlparse
from urllib import error as urllib_error
from urllib import request as urllib_request


ROOT = pathlib.Path(__file__).resolve().parent
STATIC_DIR = ROOT / "memory_dashboard"
CURRENT_USER = getpass.getuser()
PROTECTED_PIDS = {os.getpid(), os.getppid()}
APP_PATTERN = re.compile(r"/([^/]+?)\.app/Contents/")
SIZE_PATTERN = re.compile(r"([0-9.]+)([KMGTP])")
CODEX_CONFIG_PATH = pathlib.Path.home() / ".codex" / "config.toml"
CODEX_AUTH_PATH = pathlib.Path.home() / ".codex" / "auth.json"


def run_command(*args: str) -> str:
    completed = subprocess.run(
        args,
        capture_output=True,
        check=True,
        text=True,
    )
    return completed.stdout


def parse_count(text: str) -> int:
    digits = re.sub(r"[^0-9]", "", text)
    return int(digits) if digits else 0


def parse_size(text: str) -> int:
    match = SIZE_PATTERN.search(text)
    if not match:
        return 0
    value = float(match.group(1))
    unit = match.group(2)
    power = "KMGTP".index(unit) + 1
    return int(value * (1024**power))


def human_bytes(num_bytes: int) -> str:
    if num_bytes <= 0:
        return "0 B"
    units = ["B", "KB", "MB", "GB", "TB"]
    value = float(num_bytes)
    unit_index = 0
    while value >= 1024 and unit_index < len(units) - 1:
        value /= 1024
        unit_index += 1
    precision = 0 if value >= 10 or unit_index == 0 else 1
    return f"{value:.{precision}f} {units[unit_index]}"


def process_exists(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def read_vm_stats() -> tuple[int, dict[str, int]]:
    output = run_command("vm_stat")
    lines = output.splitlines()
    header = lines[0] if lines else ""
    match = re.search(r"page size of (\d+) bytes", header)
    page_size = int(match.group(1)) if match else 4096
    stats: dict[str, int] = {}
    for line in lines[1:]:
        if ":" not in line:
            continue
        key, value = line.split(":", 1)
        normalized_key = (
            key.strip()
            .lower()
            .replace('"', "")
            .replace(" ", "_")
            .replace("-", "_")
        )
        stats[normalized_key] = parse_count(value)
    return page_size, stats


def read_swap_usage() -> dict[str, int]:
    output = run_command("sysctl", "vm.swapusage")
    return {
        "totalBytes": parse_size(re.search(r"total = ([0-9.]+[KMGTP])", output).group(1))
        if re.search(r"total = ([0-9.]+[KMGTP])", output)
        else 0,
        "usedBytes": parse_size(re.search(r"used = ([0-9.]+[KMGTP])", output).group(1))
        if re.search(r"used = ([0-9.]+[KMGTP])", output)
        else 0,
        "freeBytes": parse_size(re.search(r"free = ([0-9.]+[KMGTP])", output).group(1))
        if re.search(r"free = ([0-9.]+[KMGTP])", output)
        else 0,
    }


def read_memory_pressure() -> int | None:
    output = run_command("memory_pressure", "-Q")
    match = re.search(r"System-wide memory free percentage:\s+(\d+)%", output)
    return int(match.group(1)) if match else None


def read_footprint_map() -> dict[int, int]:
    output = run_command("top", "-l", "1", "-stats", "pid,mem", "-o", "mem")
    values: dict[int, int] = {}
    header_seen = False
    for line in output.splitlines():
        stripped = line.strip()
        if not stripped:
            continue
        if re.fullmatch(r"PID\s+MEM", stripped):
            header_seen = True
            continue
        if not header_seen:
            continue

        parts = stripped.split()
        if len(parts) < 2 or not parts[0].isdigit():
            continue

        values[int(parts[0])] = parse_size(parts[1])
    return values


def short_command(command: str, limit: int = 96) -> str:
    if len(command) <= limit:
        return command
    return f"{command[: limit - 1]}..."


def detect_app_name(command: str) -> str:
    match = APP_PATTERN.search(command)
    if match:
        return match.group(1)
    first_token = command.split(None, 1)[0] if command else ""
    if first_token:
        return pathlib.Path(first_token).name
    return "unknown"


def detect_process_label(command: str, app_name: str) -> str:
    executable_match = re.search(r"/MacOS/([^/]+?)(?:\s--|$)", command)
    if executable_match:
        return executable_match.group(1)
    first_token = command.split(None, 1)[0] if command else ""
    if first_token:
        return pathlib.Path(first_token).name
    return app_name


def killability_for(pid: int, command: str) -> tuple[bool, str | None]:
    if pid in PROTECTED_PIDS:
        return False, "dashboard process"
    if "memory_dashboard_server.py" in command:
        return False, "dashboard process"
    return True, None


def list_processes() -> list[dict[str, Any]]:
    output = run_command("ps", "-axo", "pid=,ppid=,user=,%cpu=,%mem=,rss=,command=")
    try:
        footprint_map = read_footprint_map()
    except Exception:
        footprint_map = {}
    processes: list[dict[str, Any]] = []
    for line in output.splitlines():
        parts = line.split(None, 6)
        if len(parts) < 7:
            continue
        pid_text, ppid_text, user, cpu_text, mem_text, rss_text, command = parts
        if user != CURRENT_USER:
            continue
        pid = int(pid_text)
        rss_kib = int(rss_text)
        app_name = detect_app_name(command)
        process_label = detect_process_label(command, app_name)
        killable, protected_reason = killability_for(pid, command)
        processes.append(
            {
                "pid": pid,
                "ppid": int(ppid_text),
                "user": user,
                "cpuPercent": float(cpu_text),
                "memoryPercent": float(mem_text),
                "rssBytes": rss_kib * 1024,
                "footprintBytes": footprint_map.get(pid, 0),
                "ucomm": process_label,
                "appName": app_name,
                "command": command,
                "commandShort": short_command(command),
                "killable": killable,
                "protectedReason": protected_reason,
            }
        )
    processes.sort(key=lambda item: item["rssBytes"], reverse=True)
    return processes


def group_processes(processes: list[dict[str, Any]], total_memory_bytes: int) -> list[dict[str, Any]]:
    grouped: dict[str, dict[str, Any]] = defaultdict(
        lambda: {
            "appName": "",
            "count": 0,
            "rssBytes": 0,
            "footprintBytes": 0,
            "cpuPercent": 0.0,
            "killableCount": 0,
            "examplePids": [],
        }
    )
    for process in processes:
        bucket = grouped[process["appName"]]
        bucket["appName"] = process["appName"]
        bucket["count"] += 1
        bucket["rssBytes"] += process["rssBytes"]
        bucket["footprintBytes"] += process["footprintBytes"]
        bucket["cpuPercent"] += process["cpuPercent"]
        bucket["killableCount"] += 1 if process["killable"] else 0
        if len(bucket["examplePids"]) < 3:
            bucket["examplePids"].append(process["pid"])

    groups = list(grouped.values())
    groups.sort(key=lambda item: item["rssBytes"], reverse=True)
    for group in groups:
        group["memoryPercent"] = (
            round(group["rssBytes"] / total_memory_bytes * 100, 2) if total_memory_bytes else 0.0
        )
        group["footprintPercent"] = (
            round(group["footprintBytes"] / total_memory_bytes * 100, 2) if total_memory_bytes else 0.0
        )
        group["cpuPercent"] = round(group["cpuPercent"], 2)
    return groups


def memory_overview() -> dict[str, Any]:
    total_memory = int(run_command("sysctl", "-n", "hw.memsize").strip())
    page_size, stats = read_vm_stats()
    free_bytes = stats.get("pages_free", 0) * page_size
    speculative_bytes = stats.get("pages_speculative", 0) * page_size
    purgeable_bytes = stats.get("pages_purgeable", 0) * page_size
    available_bytes = free_bytes + speculative_bytes + purgeable_bytes
    active_bytes = stats.get("pages_active", 0) * page_size
    inactive_bytes = stats.get("pages_inactive", 0) * page_size
    wired_bytes = stats.get("pages_wired_down", 0) * page_size
    compressed_bytes = stats.get("pages_occupied_by_compressor", 0) * page_size
    used_bytes = max(total_memory - available_bytes, 0)
    pressure_free_percent = read_memory_pressure()
    swap = read_swap_usage()
    return {
        "timestamp": dt.datetime.now().isoformat(),
        "memory": {
            "totalBytes": total_memory,
            "usedBytes": used_bytes,
            "availableBytes": available_bytes,
            "freeBytes": free_bytes,
            "speculativeBytes": speculative_bytes,
            "purgeableBytes": purgeable_bytes,
            "activeBytes": active_bytes,
            "inactiveBytes": inactive_bytes,
            "wiredBytes": wired_bytes,
            "compressedBytes": compressed_bytes,
            "pressureFreePercent": pressure_free_percent,
        },
        "swap": swap,
    }


def build_snapshot() -> dict[str, Any]:
    overview = memory_overview()
    processes = list_processes()
    return {
        "generatedAt": overview["timestamp"],
        "overview": overview,
        "processes": processes,
        "appGroups": group_processes(processes, overview["memory"]["totalBytes"]),
        "meta": {
            "currentUser": CURRENT_USER,
            "serverPid": os.getpid(),
            "protectedPids": sorted(PROTECTED_PIDS),
            "footprintSource": "top MEM",
        },
    }


def summarize_snapshot(snapshot: dict[str, Any]) -> dict[str, Any]:
    overview = snapshot["overview"]
    memory = overview["memory"]
    swap = overview["swap"]
    processes_by_footprint = sorted(
        snapshot["processes"],
        key=lambda item: (item["footprintBytes"], item["rssBytes"]),
        reverse=True,
    )
    top_processes = []
    for process in processes_by_footprint[:12]:
        top_processes.append(
            {
                "appName": process["appName"],
                "pid": process["pid"],
                "cpuPercent": process["cpuPercent"],
                "rssBytes": process["rssBytes"],
                "rssHuman": human_bytes(process["rssBytes"]),
                "footprintBytes": process["footprintBytes"],
                "footprintHuman": human_bytes(process["footprintBytes"]),
                "command": process["commandShort"],
                "killable": process["killable"],
            }
        )

    app_groups_by_footprint = sorted(
        snapshot["appGroups"],
        key=lambda item: (item["footprintBytes"], item["rssBytes"]),
        reverse=True,
    )
    top_apps = []
    for group in app_groups_by_footprint[:8]:
        top_apps.append(
            {
                "appName": group["appName"],
                "processCount": group["count"],
                "killableCount": group["killableCount"],
                "cpuPercent": group["cpuPercent"],
                "rssBytes": group["rssBytes"],
                "rssHuman": human_bytes(group["rssBytes"]),
                "footprintBytes": group["footprintBytes"],
                "footprintHuman": human_bytes(group["footprintBytes"]),
                "memoryPercent": group["memoryPercent"],
                "footprintPercent": group["footprintPercent"],
            }
        )

    return {
        "generatedAt": snapshot["generatedAt"],
        "memory": {
            "totalBytes": memory["totalBytes"],
            "totalHuman": human_bytes(memory["totalBytes"]),
            "usedBytes": memory["usedBytes"],
            "usedHuman": human_bytes(memory["usedBytes"]),
            "availableBytes": memory["availableBytes"],
            "availableHuman": human_bytes(memory["availableBytes"]),
            "compressedBytes": memory["compressedBytes"],
            "compressedHuman": human_bytes(memory["compressedBytes"]),
            "wiredBytes": memory["wiredBytes"],
            "wiredHuman": human_bytes(memory["wiredBytes"]),
            "pressureFreePercent": memory["pressureFreePercent"],
        },
        "swap": {
            "usedBytes": swap["usedBytes"],
            "usedHuman": human_bytes(swap["usedBytes"]),
            "totalBytes": swap["totalBytes"],
            "totalHuman": human_bytes(swap["totalBytes"]),
            "freeBytes": swap["freeBytes"],
            "freeHuman": human_bytes(swap["freeBytes"]),
        },
        "topApps": top_apps,
        "topProcesses": top_processes,
    }


def load_codex_runtime_settings() -> dict[str, str]:
    if not CODEX_CONFIG_PATH.exists():
        raise RuntimeError(f"Codex config not found: {CODEX_CONFIG_PATH}")
    if not CODEX_AUTH_PATH.exists():
        raise RuntimeError(f"Codex auth file not found: {CODEX_AUTH_PATH}")

    config = tomllib.loads(CODEX_CONFIG_PATH.read_text())
    auth = json.loads(CODEX_AUTH_PATH.read_text())
    provider_name = config.get("model_provider")
    model = config.get("model")
    if not provider_name or not model:
        raise RuntimeError("Codex config missing model provider or model")

    providers = config.get("model_providers", {})
    provider = providers.get(provider_name)
    if not provider:
        raise RuntimeError(f"Provider '{provider_name}' not found in Codex config")

    base_url = provider.get("base_url")
    if not base_url:
        raise RuntimeError(f"Provider '{provider_name}' missing base_url")

    if provider.get("requires_openai_auth"):
        api_key = auth.get("OPENAI_API_KEY")
    else:
        api_key = auth.get("API_KEY")

    if not api_key:
        raise RuntimeError("No API key found for the current Codex provider")

    return {
        "providerName": provider_name,
        "model": model,
        "baseUrl": base_url.rstrip("/"),
        "wireApi": provider.get("wire_api", "responses"),
        "apiKey": api_key,
    }


def extract_responses_text(payload: dict[str, Any]) -> str:
    if isinstance(payload.get("output_text"), str) and payload["output_text"].strip():
        return payload["output_text"].strip()

    chunks: list[str] = []
    for output_item in payload.get("output", []):
        if output_item.get("type") != "message":
            continue
        for content_item in output_item.get("content", []):
            item_type = content_item.get("type")
            if item_type in {"output_text", "text"}:
                text = content_item.get("text")
                if text:
                    chunks.append(text)
    return "\n".join(chunk.strip() for chunk in chunks if chunk.strip()).strip()


def parse_sse_response(raw_text: str) -> dict[str, Any]:
    completed_payload: dict[str, Any] | None = None
    collected_text: list[str] = []

    for block in raw_text.split("\n\n"):
        data_lines = []
        for line in block.splitlines():
            if line.startswith("data:"):
                data_lines.append(line[5:].strip())
        if not data_lines:
            continue

        data_text = "\n".join(data_lines).strip()
        if not data_text or data_text == "[DONE]":
            continue

        event = json.loads(data_text)
        event_type = event.get("type")
        if event_type == "response.output_text.done" and event.get("text"):
            collected_text.append(event["text"])
        if event_type == "response.completed":
            completed_payload = event.get("response")

    if completed_payload:
        return completed_payload
    if collected_text:
        return {"output_text": "\n".join(collected_text)}
    raise RuntimeError("Responses API returned SSE but no completed payload was found")


def request_ai_interpretation(snapshot: dict[str, Any]) -> dict[str, Any]:
    settings = load_codex_runtime_settings()
    summary = summarize_snapshot(snapshot)
    prompt = (
        "你是一个本机内存与进程诊断助手。"
        "请基于下面这份实时快照，用简体中文给出简洁、可执行的判断。"
        "输出格式严格使用以下四段标题：\n"
        "总体判断\n"
        "重点发现\n"
        "建议顺序\n"
        "不要误杀\n\n"
        "要求：\n"
        "1. 不要编造不存在的数据。\n"
        "2. 重点指出最值得处理的应用或进程。\n"
        "3. 建议顺序最多 5 条，每条都要说明原因。\n"
        "4. 如果当前快照看起来已经改善，也要明确说明。\n\n"
        f"实时快照 JSON:\n{json.dumps(summary, ensure_ascii=False, indent=2)}"
    )

    body = json.dumps(
        {
            "model": settings["model"],
            "input": prompt,
            "max_output_tokens": 700,
        }
    ).encode("utf-8")

    errors: list[str] = []
    for endpoint in ("/v1/responses", "/responses"):
        url = f"{settings['baseUrl']}{endpoint}"
        req = urllib_request.Request(
            url,
            data=body,
            method="POST",
            headers={
                "Authorization": f"Bearer {settings['apiKey']}",
                "Content-Type": "application/json",
            },
        )
        try:
            with urllib_request.urlopen(req, timeout=45) as response:
                raw = response.read()
                content_type = response.headers.get("content-type", "")
        except urllib_error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")
            errors.append(f"{endpoint}: HTTP {exc.code} {detail[:400]}")
            continue
        except urllib_error.URLError as exc:
            errors.append(f"{endpoint}: {exc.reason}")
            continue

        raw_text = raw.decode("utf-8", errors="replace")
        if "text/event-stream" in content_type:
            payload = parse_sse_response(raw_text)
        else:
            payload = json.loads(raw_text)
        text = extract_responses_text(payload)
        if not text:
            errors.append(f"{endpoint}: empty model output")
            continue
        return {
            "text": text,
            "provider": settings["providerName"],
            "model": settings["model"],
            "baseUrl": settings["baseUrl"],
            "endpoint": endpoint,
            "generatedAt": dt.datetime.now().isoformat(),
            "snapshotAt": snapshot["generatedAt"],
        }

    raise RuntimeError("AI interpretation request failed. " + " | ".join(errors))


def find_process(pid: int) -> dict[str, Any] | None:
    for process in list_processes():
        if process["pid"] == pid:
            return process
    return None


class DashboardHandler(BaseHTTPRequestHandler):
    server_version = "MemoryDashboard/1.0"

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/api/snapshot":
            self.respond_json(HTTPStatus.OK, build_snapshot())
            return
        self.serve_static(parsed.path)

    def do_HEAD(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/api/snapshot":
            self.respond_json(HTTPStatus.OK, build_snapshot(), send_body=False)
            return
        self.serve_static(parsed.path, send_body=False)

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/api/interpretation":
            try:
                interpretation = request_ai_interpretation(build_snapshot())
            except Exception as exc:
                self.respond_json(HTTPStatus.BAD_GATEWAY, {"error": str(exc)})
                return
            self.respond_json(HTTPStatus.OK, interpretation)
            return

        match = re.fullmatch(r"/api/processes/(\d+)/terminate", parsed.path)
        if not match:
            self.respond_json(HTTPStatus.NOT_FOUND, {"error": "not found"})
            return
        pid = int(match.group(1))
        process = find_process(pid)
        if not process:
            self.respond_json(HTTPStatus.NOT_FOUND, {"error": f"Process {pid} not found"})
            return
        if not process["killable"]:
            self.respond_json(
                HTTPStatus.FORBIDDEN,
                {
                    "error": f"Process {pid} is protected",
                    "protectedReason": process["protectedReason"],
                },
            )
            return

        try:
            os.kill(pid, signal.SIGTERM)
        except ProcessLookupError:
            self.respond_json(HTTPStatus.GONE, {"ok": True, "message": "Process already exited", "pid": pid})
            return
        except PermissionError:
            self.respond_json(HTTPStatus.FORBIDDEN, {"error": f"No permission to terminate {pid}"})
            return

        deadline = time.monotonic() + 1.2
        while time.monotonic() < deadline:
            if not process_exists(pid):
                self.respond_json(
                    HTTPStatus.OK,
                    {"ok": True, "message": f"Process {pid} exited", "pid": pid, "stillRunning": False},
                )
                return
            time.sleep(0.1)

        self.respond_json(
            HTTPStatus.OK,
            {
                "ok": True,
                "message": f"Sent SIGTERM to {pid}",
                "pid": pid,
                "stillRunning": process_exists(pid),
            },
        )

    def serve_static(self, raw_path: str, send_body: bool = True) -> None:
        request_path = raw_path or "/"
        relative_path = "index.html" if request_path == "/" else request_path.lstrip("/")
        target = (STATIC_DIR / relative_path).resolve()
        if not str(target).startswith(str(STATIC_DIR.resolve())) or not target.is_file():
            self.respond_json(HTTPStatus.NOT_FOUND, {"error": "not found"})
            return

        mime_type, _ = mimetypes.guess_type(str(target))
        body = target.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", mime_type or "application/octet-stream")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if send_body:
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                return

    def respond_json(self, status: HTTPStatus, payload: dict[str, Any], send_body: bool = True) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if send_body:
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                return

    def log_message(self, format: str, *args: Any) -> None:
        sys.stderr.write("%s - - [%s] %s\n" % (self.address_string(), self.log_date_time_string(), format % args))


def main() -> None:
    parser = argparse.ArgumentParser(description="Local memory dashboard with process controls")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host, default: 127.0.0.1")
    parser.add_argument("--port", type=int, default=8765, help="Bind port, default: 8765")
    args = parser.parse_args()

    if not STATIC_DIR.exists():
        raise SystemExit(f"Static directory not found: {STATIC_DIR}")

    server = ThreadingHTTPServer((args.host, args.port), DashboardHandler)
    print(f"Memory dashboard running on http://{args.host}:{args.port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
