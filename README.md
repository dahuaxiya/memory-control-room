# Memory Control Room

[中文说明](./README.zh-CN.md)

Local tools collected in one place for:

- visualizing macOS memory pressure and per-process RSS
- manually terminating current-user processes from a local dashboard
- generating an on-demand AI interpretation of the current memory snapshot
- keeping a few related traffic-analysis helper scripts that were used during local experiments

## Run the dashboard

```bash
python3 memory_dashboard_server.py
```

Then open `http://127.0.0.1:8765`.

If port `8765` is already in use:

```bash
python3 memory_dashboard_server.py --port 8766
```

## What is included

- `memory_dashboard_server.py`: local HTTP server for memory/process APIs and AI interpretation
- `memory_dashboard/`: frontend dashboard assets
- `extract_unfollow.py`, `extract_unfollow_compare.py`, `outlook_capture.py`, `run_batch_cn.py`: helper scripts kept from the original workspace
- `unfollow_api_doc.md`: sanitized notes derived from local captures

## What is intentionally excluded

This public repository does **not** include raw capture artifacts or extracted JSON that contain sensitive values such as session identifiers, device identifiers, request signatures, or tokens.

Excluded artifacts:

- `live_unfollow.mitm`
- `unfollow_extract.json`
- `unfollow_compare.json`

## Notes

- The dashboard only exposes process termination for the current user and sends `SIGTERM`.
- The AI interpretation endpoint reads the local Codex runtime configuration from `~/.codex/config.toml` and credentials from `~/.codex/auth.json` at request time. Those files are not part of this repository.
