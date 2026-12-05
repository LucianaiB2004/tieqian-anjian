#!/usr/bin/env bash
# 一键启动：本地 Spark-X2.5-1.7B（llama-server，127.0.0.1:8080）+ 贴前安检桥接服务（127.0.0.1:4180）
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
LLAMA_PORT="${LLAMA_PORT:-8080}"; PORT="${PORT:-4180}"
MODEL="${MODEL:-$ROOT/runtime/Spark-X2.5-1.7B-Q4_K_M.gguf}"
mkdir -p "$ROOT/runtime/logs"
if curl -s "127.0.0.1:$LLAMA_PORT/health" | grep -q ok; then
  echo "✓ llama-server 已在 127.0.0.1:$LLAMA_PORT 运行"
else
  [ -f "$MODEL" ] || { echo "✗ 找不到模型 $MODEL"; exit 1; }
  echo "… 启动本地模型 $(basename "$MODEL")"
  "$ROOT/runtime/llama-b12242/llama-server" -m "$MODEL" --host 127.0.0.1 --port "$LLAMA_PORT" -c 8192 -np 2 -t "$(nproc)" --jinja > "$ROOT/runtime/logs/llama.log" 2>&1 &
  echo $! > "$ROOT/runtime/llama.pid"
  for i in $(seq 1 90); do curl -s "127.0.0.1:$LLAMA_PORT/health" | grep -q ok && break; sleep 1; done
  curl -s "127.0.0.1:$LLAMA_PORT/health" | grep -q ok || { echo "✗ 模型启动失败，见 runtime/logs/llama.log"; exit 1; }
  echo "✓ 模型已就绪"
fi
pkill -f "$ROOT/app/server/server.mjs" 2>/dev/null || true
cd "$ROOT/app"
LLAMA_URL="http://127.0.0.1:$LLAMA_PORT" PORT="$PORT" nohup node "$ROOT/app/server/server.mjs" > "$ROOT/runtime/logs/bridge.log" 2>&1 &
echo $! > "$ROOT/runtime/bridge.pid"
sleep 1
echo "✓ 贴前安检已启动：http://127.0.0.1:$PORT"
echo "  停止：kill \$(cat runtime/bridge.pid) \$(cat runtime/llama.pid 2>/dev/null)"
