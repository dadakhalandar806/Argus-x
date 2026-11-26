#!/bin/sh

set -e

# 获取脚本所在目录
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
BUILD_DIR="$SCRIPT_DIR"

# 存储所有子进程的 PID
pids=""

# 清理函数：优雅关闭所有服务
cleanup() {
    echo ""
    echo "🛑 正在关闭所有服务..."
    
    # 发送 SIGTERM 信号给所有子进程
    for pid in $pids; do
        if kill -0 "$pid" 2>/dev/null; then
            service_name=$(ps -p "$pid" -o comm= 2>/dev/null || echo "unknown")
            echo "   关闭进程 $pid ($service_name)..."
            kill -TERM "$pid" 2>/dev/null
        fi
    done
    
    # 等待所有进程退出（最多等待 5 秒）
    sleep 1
    for pid in $pids; do
        if kill -0 "$pid" 2>/dev/null; then
            # 如果还在运行，等待最多 4 秒
            timeout=4
            while [ $timeout -gt 0 ] && kill -0 "$pid" 2>/dev/null; do
                sleep 1
                timeout=$((timeout - 1))
            done
            # 如果仍然在运行，强制关闭
            if kill -0 "$pid" 2>/dev/null; then
                echo "   强制关闭进程 $pid..."
                kill -KILL "$pid" 2>/dev/null
            fi
        fi
    done
    
    echo "✅ 所有服务已关闭"
    exit 0
}

echo "🚀 开始启动所有服务..."
echo ""

# 切换到构建目录
cd "$BUILD_DIR" || exit 1

ls -lah

DEFAULT_PACKAGED_DB_PATH="/app/db/custom.db"
DEFAULT_PACKAGED_DATABASE_URL="file:$DEFAULT_PACKAGED_DB_PATH"

# Python 依赖在构建阶段安装进部署产物，不复用 Sandbox 的 /home/z/.venv。
# Next.js 及其启动的子进程都会继承这组路径。
# 优先使用打包的独立解释器（python-runtime/python/bin/python3.12）：wheel 是按
# cp 版本编译的，镜像 python 版本不一致会导致 ImportError；打包的解释器保证
# 运行期版本与构建期完全一致。
BUNDLED_PY=""
if [ -f "/app/python-runtime/python/bin/python3.12" ]; then
    BUNDLED_PY="/app/python-runtime/python/bin/python3.12"
elif [ -f "$BUILD_DIR/python-runtime/python/bin/python3.12" ]; then
    BUNDLED_PY="$BUILD_DIR/python-runtime/python/bin/python3.12"
fi
if [ -d "/app/python-runtime/site-packages" ]; then
    export PYTHONPATH="/app/python-runtime/site-packages:/app/next-service-dist${PYTHONPATH:+:$PYTHONPATH}"
    export PATH="/app/python-runtime/site-packages/bin:$PATH"
    export PYTHONDONTWRITEBYTECODE=1
    export PYTHONUNBUFFERED=1
    echo "🐍 已启用部署包内 Python runtime: $([ -n "$BUNDLED_PY" ] && "$BUNDLED_PY" --version 2>&1 || python --version 2>&1)"
fi

# 启动 Next.js 服务器
if [ -f "./next-service-dist/server.js" ]; then
    echo "🚀 启动 Next.js 服务器..."
    cd next-service-dist/ || exit 1
    
    # 设置环境变量
    export NODE_ENV=production
    export PORT="${PORT:-3000}"
    export HOSTNAME="${HOSTNAME:-0.0.0.0}"
    export DATABASE_URL="${DATABASE_URL:-$DEFAULT_PACKAGED_DATABASE_URL}"

    if [ "$DATABASE_URL" = "$DEFAULT_PACKAGED_DATABASE_URL" ]; then
        if [ ! -f "$DEFAULT_PACKAGED_DB_PATH" ]; then
            echo "❌ 未找到打包后的数据库文件 $DEFAULT_PACKAGED_DB_PATH"
            echo "   为避免生产环境启动到空数据库，启动已终止"
            exit 1
        fi

        echo "🗄️  当前使用打包数据库: $DEFAULT_PACKAGED_DB_PATH"
    else
        echo "🗄️  当前使用外部指定数据库: $DATABASE_URL"
    fi
    
    # 后台启动 Next.js
    bun server.js &
    NEXT_PID=$!
    pids="$NEXT_PID"
    
    # 等待一小段时间检查进程是否成功启动
    sleep 1
    if ! kill -0 "$NEXT_PID" 2>/dev/null; then
        echo "❌ Next.js 服务器启动失败"
        exit 1
    else
        echo "✅ Next.js 服务器已启动 (PID: $NEXT_PID, Port: $PORT)"
    fi
    
    cd ../
else
    echo "⚠️  未找到 Next.js 服务器文件: ./next-service-dist/server.js"
fi

# 启动 ARGUS-X Python CV 引擎 (port 3030)
# the packaged service lives at <build>/argus-cv; runtime data (uploads,
# datasets, sqlite) must be writable → seed /tmp/argus-data from the package
# and point ARGUS_DATA_DIR at it (config.py honours the env override).
ARGUS_CV_DIR=""
for cand in "$BUILD_DIR/argus-cv" "/app/argus-cv" "./argus-cv"; do
    if [ -f "$cand/argus/main.py" ]; then
        ARGUS_CV_DIR="$cand"
        break
    fi
done
if [ -n "$ARGUS_CV_DIR" ]; then
    echo "🚀 启动 ARGUS-X CV 引擎..."
    PYBIN="${BUNDLED_PY:-$(command -v python3 || command -v python)}"
    if [ -n "$PYBIN" ]; then
        ARGUS_DATA_DIR="${ARGUS_DATA_DIR:-/tmp/argus-data}"
        export ARGUS_DATA_DIR
        if [ ! -f "$ARGUS_DATA_DIR/argus.db" ]; then
            echo "  - 初始化 CV 数据目录: $ARGUS_DATA_DIR"
            mkdir -p "$ARGUS_DATA_DIR"
            cp -r "$ARGUS_CV_DIR/data/." "$ARGUS_DATA_DIR/" 2>/dev/null || true
        fi
        (cd "$ARGUS_CV_DIR" && "$PYBIN" -m uvicorn argus.main:app --host 0.0.0.0 --port 3030) &
        CV_PID=$!
        pids="$pids $CV_PID"
        sleep 1
        if kill -0 "$CV_PID" 2>/dev/null; then
            echo "✅ ARGUS-X CV 引擎已启动 (PID: $CV_PID, Port: 3030)"
        else
            echo "⚠️  ARGUS-X CV 引擎启动失败，将由 Next.js ensure-engine 重试"
        fi
    else
        echo "⚠️  未找到 python，CV 引擎无法启动"
    fi
else
    echo "ℹ️  argus-cv 未打包，跳过 CV 引擎启动"
fi

# 启动 mini-services
if [ -f "./mini-services-start.sh" ]; then
    echo "🚀 启动 mini-services..."
    
    # 运行启动脚本（从根目录运行，脚本内部会处理 mini-services-dist 目录）
    sh ./mini-services-start.sh &
    MINI_PID=$!
    pids="$pids $MINI_PID"
    
    # 等待一小段时间检查进程是否成功启动
    sleep 1
    if ! kill -0 "$MINI_PID" 2>/dev/null; then
        echo "⚠️  mini-services 可能启动失败，但继续运行..."
    else
        echo "✅ mini-services 已启动 (PID: $MINI_PID)"
    fi
elif [ -d "./mini-services-dist" ]; then
    echo "⚠️  未找到 mini-services 启动脚本，但目录存在"
else
    echo "ℹ️  mini-services 目录不存在，跳过"
fi

# 启动 Caddy（如果存在 Caddyfile）
echo "🚀 启动 Caddy..."

# Caddy 作为前台进程运行（主进程）
echo "✅ Caddy 已启动（前台运行）"
echo ""
echo "🎉 所有服务已启动！"
echo ""
echo "💡 按 Ctrl+C 停止所有服务"
echo ""

# Caddy 作为主进程运行
exec caddy run --config Caddyfile --adapter caddyfile
