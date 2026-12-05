#!/usr/bin/env bash
# 真断网验证：在一个没有任何外网网卡的网络命名空间里（unshare -n，只有 lo），
# 启动 llama-server + 桥接服务，跑一次完整的文件夹安检并截图。
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/shots"; mkdir -p "$OUT"
LOG="$OUT/offline-check.log"
exec unshare -rn bash -c '
ROOT="'"$ROOT"'"; OUT="'"$OUT"'"
ip link set lo up
{
echo "=== 贴前安检 · 断网验证  $(date "+%F %T %Z") ==="
echo "--- 网络命名空间内的网卡（应只有 lo）:"; ip -br addr
echo "--- 路由表（应为空）:"; ip route; echo "(end)"
echo "--- 外网连通性测试:"
curl -sS -m 3 https://www.baidu.com -o /dev/null && echo "外网：可访问（异常）" || echo "外网：不可访问（符合预期）"
curl -sS -m 3 http://223.5.5.5 -o /dev/null && echo "223.5.5.5：可访问（异常）" || echo "223.5.5.5：不可访问（符合预期）"
cd "$ROOT/runtime" && ./llama-b12242/llama-server -m Spark-X2.5-1.7B-Q4_K_M.gguf --host 127.0.0.1 --port 8080 -c 8192 -np 2 -t "$(nproc)" --jinja > /tmp/offline-llama.log 2>&1 &
LP=$!
for i in $(seq 1 60); do curl -s 127.0.0.1:8080/health | grep -q ok && break; sleep 1; done
echo "--- llama-server /health:"; curl -s 127.0.0.1:8080/health; echo
cd "$ROOT/app" && node server/server.mjs > /tmp/offline-bridge.log 2>&1 &
BP=$!; sleep 2
for i in $(seq 1 30); do curl -s 127.0.0.1:4180/api/status | grep -q "\"tps\":[0-9]" && break; sleep 1; done
echo "--- 桥接服务 /api/status:"; curl -s 127.0.0.1:4180/api/status; echo
echo "--- 断网状态下对 demo/my-project 做文件夹安检:"
ID=$(curl -s -X POST 127.0.0.1:4180/api/jobs/path -H "content-type: application/json" -d "{\"path\":\"$ROOT/demo/my-project\"}" | sed -E "s/.*\"id\":\"([^\"]+)\".*/\1/")
curl -sN -m 180 127.0.0.1:4180/api/jobs/$ID/events > /dev/null
curl -s 127.0.0.1:4180/api/jobs/$ID | node -e "let s=\"\";process.stdin.on(\"data\",d=>s+=d).on(\"end\",()=>{const d=JSON.parse(s);console.log(JSON.stringify(d.summary));for(const i of d.items)console.log(i.label.padEnd(4,\"　\"),i.file+\":\"+i.line,i.marker||\"(保留)\",\"—\",i.reason)})"
echo "--- 断网状态下浏览器截图:"
cd "$ROOT/tools" && node offline-shot.mjs && echo "截图：$OUT/offline-browser.png"
kill $BP $LP 2>/dev/null
echo "=== 结束 $(date "+%T") ==="
} 2>&1 | tee "$OUT/offline-check.log"
'
