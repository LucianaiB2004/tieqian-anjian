#!/usr/bin/env bash
# 贴前安检 · 一键准备运行时（幂等）
# 下载官方模型 + llama.cpp b12242 CPU 版到 runtime/，不启动服务。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
RUNTIME="$ROOT/runtime"
MODEL_NAME="Spark-X2.5-1.7B-Q4_K_M.gguf"
MODEL_PATH="$RUNTIME/$MODEL_NAME"
MODEL_URL="https://huggingface.co/XHToken/Spark-X2.5-1.7B-GGUF/resolve/main/Spark-X2.5-1.7B-Q4_K_M.gguf"
MODEL_SHA256="902bde2522394954ac17821b3e5fd0df02defbc6944f122253f2580acf0503f4"
MODEL_BYTES=1107457856
MODEL_HF_COMMIT="1f7fa33b1245c14730da39e125714ad3a327901b"

LLAMA_TAG="b12242"
LLAMA_DIR="$RUNTIME/llama-b12242"
LLAMA_ASSET="llama-b12242-bin-ubuntu-x64.tar.gz"
LLAMA_URL="https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA_TAG}/${LLAMA_ASSET}"

need() {
  command -v "$1" >/dev/null 2>&1 || { echo "✗ 缺少命令：$1"; exit 1; }
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    echo "✗ 需要 sha256sum 或 shasum 以校验模型" >&2
    exit 1
  fi
}

echo "=== 贴前安检 · setup ==="
echo "目录：$ROOT"

# —— 1. 依赖检查 ——
need curl
need tar
if ! command -v node >/dev/null 2>&1; then
  echo "✗ 未找到 node。请先安装 Node.js ≥ 18：https://nodejs.org/"
  exit 1
fi
NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "$NODE_MAJOR" -lt 18 ]; then
  echo "✗ Node 版本过低：$(node -v)。需要 ≥ 18。"
  exit 1
fi
echo "✓ Node $(node -v)"

# —— 2. 平台检查（自动准备仅支持 Linux x86_64） ——
OS="$(uname -s)"
ARCH="$(uname -m)"
case "$OS/$ARCH" in
  Linux/x86_64|Linux/amd64)
    echo "✓ 平台：$OS $ARCH（将自动准备 llama.cpp ${LLAMA_TAG} CPU 版）"
    ;;
  Darwin/*)
    echo "✗ 当前是 macOS（$ARCH）。setup.sh 不会自动下载二进制。"
    echo "  手工步骤："
    echo "  1) 下载模型到 $MODEL_PATH（见 runtime/模型说明.txt），并校验 SHA-256。"
    echo "  2) 打开 https://github.com/ggml-org/llama.cpp/releases/tag/${LLAMA_TAG}"
    echo "     - Apple Silicon：llama-b12242-bin-macos-arm64.tar.gz"
    echo "     - Intel：llama-b12242-bin-macos-x64.tar.gz"
    echo "  3) 解压后得到 llama-b12242/，整夹放到 $LLAMA_DIR"
    echo "     需存在可执行文件：$LLAMA_DIR/llama-server"
    echo "  4) 再执行 ./start.sh"
    echo "  或从源码构建（tag ${LLAMA_TAG}）："
    echo "     git clone https://github.com/ggml-org/llama.cpp.git && cd llama.cpp"
    echo "     git checkout ${LLAMA_TAG}"
    echo "     cmake -B build -DGGML_NATIVE=ON && cmake --build build -j --target llama-server"
    echo "     然后将 build/bin/llama-server 及同目录依赖库整理到 $LLAMA_DIR"
    exit 1
    ;;
  *)
    echo "✗ 未支持自动准备的平台：$OS $ARCH"
    echo "  Linux x86_64 以外请手工获取 llama.cpp ${LLAMA_TAG}，使 $LLAMA_DIR/llama-server 可执行。"
    echo "  发布页：https://github.com/ggml-org/llama.cpp/releases/tag/${LLAMA_TAG}"
    echo "  源码构建："
    echo "     git clone https://github.com/ggml-org/llama.cpp.git && cd llama.cpp"
    echo "     git checkout ${LLAMA_TAG}"
    echo "     cmake -B build -DGGML_NATIVE=ON && cmake --build build -j --target llama-server"
    exit 1
    ;;
esac

# —— 3. 磁盘空间（模型 1.1GB + llama ~50MB + 余量） ——
mkdir -p "$RUNTIME" "$RUNTIME/logs"
NEED_MB=1500
if df -Pm "$RUNTIME" >/dev/null 2>&1; then
  AVAIL_MB="$(df -Pm "$RUNTIME" | awk 'NR==2{print $4}')"
elif df -Pk "$RUNTIME" >/dev/null 2>&1; then
  AVAIL_MB="$(df -Pk "$RUNTIME" | awk 'NR==2{print int($4/1024)}')"
else
  AVAIL_MB=""
fi
if [ -n "${AVAIL_MB:-}" ] && [ "$AVAIL_MB" -lt "$NEED_MB" ]; then
  echo "✗ 磁盘可用约 ${AVAIL_MB} MiB，建议至少 ${NEED_MB} MiB（模型约 1.1GB + 运行空间）"
  exit 1
fi
echo "✓ 磁盘空间检查通过${AVAIL_MB:+（可用约 ${AVAIL_MB} MiB）}"

# —— 4. 模型 ——
model_ok=0
if [ -f "$MODEL_PATH" ]; then
  ACTUAL_BYTES="$(wc -c < "$MODEL_PATH" | tr -d ' ')"
  ACTUAL_SHA="$(sha256_of "$MODEL_PATH")"
  if [ "$ACTUAL_BYTES" = "$MODEL_BYTES" ] && [ "$ACTUAL_SHA" = "$MODEL_SHA256" ]; then
    echo "✓ 模型已就绪（SHA-256 一致）"
    model_ok=1
  else
    echo "… 已有模型文件但校验失败，将重新下载"
    echo "  期望字节：$MODEL_BYTES  实际：$ACTUAL_BYTES"
    echo "  期望 SHA：$MODEL_SHA256"
    echo "  实际 SHA：$ACTUAL_SHA"
    rm -f "$MODEL_PATH"
  fi
fi

if [ "$model_ok" -eq 0 ]; then
  echo "… 下载模型（约 1.1 GB）"
  echo "  来源：$MODEL_URL"
  echo "  HF commit：$MODEL_HF_COMMIT"
  TMP="$MODEL_PATH.partial"
  rm -f "$TMP"
  if ! curl -fL --retry 3 --retry-delay 2 -o "$TMP" "$MODEL_URL"; then
    echo "✗ 模型下载失败"
    rm -f "$TMP"
    exit 1
  fi
  ACTUAL_BYTES="$(wc -c < "$TMP" | tr -d ' ')"
  ACTUAL_SHA="$(sha256_of "$TMP")"
  if [ "$ACTUAL_BYTES" != "$MODEL_BYTES" ] || [ "$ACTUAL_SHA" != "$MODEL_SHA256" ]; then
    echo "✗ 模型校验失败，已删除不完整文件"
    echo "  期望字节：$MODEL_BYTES  实际：$ACTUAL_BYTES"
    echo "  期望 SHA：$MODEL_SHA256"
    echo "  实际 SHA：$ACTUAL_SHA"
    rm -f "$TMP"
    exit 1
  fi
  mv "$TMP" "$MODEL_PATH"
  echo "✓ 模型下载并校验通过"
fi

# —— 5. llama.cpp b12242 ——
llama_ok=0
if [ -x "$LLAMA_DIR/llama-server" ]; then
  echo "✓ 已存在 $LLAMA_DIR/llama-server"
  llama_ok=1
fi

if [ "$llama_ok" -eq 0 ]; then
  echo "… 下载 llama.cpp ${LLAMA_TAG}（Ubuntu x64 CPU）"
  echo "  来源：$LLAMA_URL"
  TMP_TGZ="$RUNTIME/${LLAMA_ASSET}"
  rm -f "$TMP_TGZ"
  if ! curl -fL --retry 3 --retry-delay 2 -o "$TMP_TGZ" "$LLAMA_URL"; then
    echo "✗ llama.cpp 预编译包下载失败"
    echo "  可改从源码构建（tag ${LLAMA_TAG}）："
    echo "     git clone https://github.com/ggml-org/llama.cpp.git && cd llama.cpp"
    echo "     git checkout ${LLAMA_TAG}"
    echo "     cmake -B build -DGGML_NATIVE=ON && cmake --build build -j --target llama-server"
    echo "     将 llama-server 与依赖 .so 放到 $LLAMA_DIR （RUNPATH=\$ORIGIN）"
    rm -f "$TMP_TGZ"
    exit 1
  fi
  # 解压到临时目录再就位，避免半成品目录
  STAGE="$RUNTIME/.llama-extract-$$"
  rm -rf "$STAGE"
  mkdir -p "$STAGE"
  tar -xzf "$TMP_TGZ" -C "$STAGE"
  if [ ! -x "$STAGE/llama-b12242/llama-server" ]; then
    echo "✗ 压缩包内找不到可执行的 llama-b12242/llama-server"
    rm -rf "$STAGE" "$TMP_TGZ"
    exit 1
  fi
  rm -rf "$LLAMA_DIR"
  mv "$STAGE/llama-b12242" "$LLAMA_DIR"
  rm -rf "$STAGE" "$TMP_TGZ"
  chmod +x "$LLAMA_DIR/llama-server"
  echo "✓ llama.cpp ${LLAMA_TAG} 已安装到 $LLAMA_DIR"
fi

# —— 6. 收尾 ——
echo
echo "=== 准备完成 ==="
echo "下一步："
echo "  ./start.sh"
echo "  浏览器打开 http://127.0.0.1:4180"
echo "停止："
echo "  ./stop.sh"
echo
echo "说明：首次启动模型加载最多约 90 秒；服务只绑定 127.0.0.1（8080 模型 / 4180 桥接）。"
echo "评委演示路径见 docs/DEMO.md；本地 AI 步骤见 AGENTS.md。"
