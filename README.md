# Memory Control Room

[中文说明](./README.zh-CN.md)

Local tools for:

- visualizing macOS memory pressure and per-process RSS
- manually terminating current-user processes from a local dashboard
- generating an on-demand AI interpretation of the current memory snapshot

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

## Notes

- The dashboard only exposes process termination for the current user and sends `SIGTERM`.
- The AI interpretation endpoint reads the local Codex runtime configuration from `~/.codex/config.toml` and credentials from `~/.codex/auth.json` at request time. Those files are not part of this repository.
