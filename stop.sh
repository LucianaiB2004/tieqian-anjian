#!/usr/bin/env bash
# 贴前安检 · 停止本项目启动的进程（只杀 runtime/*.pid 里记录的 PID）
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
RUNTIME="$ROOT/runtime"

stop_pidfile() {
  local f="$1"
  local name="$2"
  if [ ! -f "$f" ]; then
    echo "· $name：无 pid 文件，跳过"
    return 0
  fi
  local pid
  pid="$(tr -d '[:space:]' < "$f" || true)"
  if [ -z "$pid" ] || ! [[ "$pid" =~ ^[0-9]+$ ]]; then
    echo "· $name：pid 文件无效，删除 $f"
    rm -f "$f"
    return 0
  fi
  if ! kill -0 "$pid" 2>/dev/null; then
    echo "· $name：进程 $pid 已不在，清理 $f"
    rm -f "$f"
    return 0
  fi
  # 只杀该 PID，不按名字全局 pkill，避免误伤用户其他进程
  kill "$pid" 2>/dev/null || true
  for i in 1 2 3 4 5; do
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.4
  done
  if kill -0 "$pid" 2>/dev/null; then
    echo "… $name：$pid 未退出，发送 SIGKILL"
    kill -9 "$pid" 2>/dev/null || true
  fi
  rm -f "$f"
  echo "✓ 已停止 $name（pid $pid）"
}

echo "=== 贴前安检 · stop ==="
stop_pidfile "$RUNTIME/bridge.pid" "桥接服务"
stop_pidfile "$RUNTIME/llama.pid" "llama-server"
# 兼容旧版可能留下的 server.pid（本包 start.sh 不写，但清理无害）
stop_pidfile "$RUNTIME/server.pid" "server(旧)"
echo "完成。若页面仍开着，刷新会显示未连接；可再执行 ./start.sh。"
