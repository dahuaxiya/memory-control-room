# Memory Control Room

[English README](./README.md)

这是一个本地网站项目，当前主要包括：

- 可视化展示 macOS 内存压力、Swap 和各进程 RSS
- 在本地仪表盘里手动结束当前用户的进程
- 手动触发 AI，对当前内存快照做中文解读

## 启动仪表盘

```bash
python3 memory_dashboard_server.py
```

启动后打开：

```text
http://127.0.0.1:8765
```

如果 `8765` 端口已经被占用，可以改用：

```bash
python3 memory_dashboard_server.py --port 8766
```

## 当前功能

仪表盘目前支持：

- 展示物理内存、压缩内存、Swap、内存压力
- 以表格方式查看当前用户进程的 RSS、CPU、命令行和 PID
- 按搜索词和内存阈值筛选进程
- 以饼图展示当前“可见进程”的内存占比分布
- 手动对单个进程发送 `SIGTERM`
- 手动触发 AI 解读，输出“总体判断 / 重点发现 / 建议顺序 / 不要误杀”

## 仓库内容

- `memory_dashboard_server.py`
  本地 HTTP 服务，负责读取系统内存/进程信息，并提供 AI 解读接口。

- `memory_dashboard/`
  前端静态资源，包括页面、样式和交互脚本。

## 说明

- 仪表盘只允许结束当前用户的进程，不提供 root 级别的强制管理能力。
- 结束进程时发送的是 `SIGTERM`，不是 `SIGKILL`。
- AI 解读接口会在运行时读取本机的 Codex 配置：
  - `~/.codex/config.toml`
  - `~/.codex/auth.json`
- 上述本机配置和凭据不属于本仓库内容，也不会暴露给浏览器前端。
