#!/usr/bin/env bash
# LinkMind 一键启动脚本
# 详见 set_linkmind_env.sh 了解"宿主环境污染清理 + .env 加载"的实现

set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

# ---- 加载 LinkMind 专用环境变量（清除宿主污染 + source deploy/.env）----
# shellcheck disable=SC1091
source ./set_linkmind_env.sh

# ---- 启动 ----
echo "[up.sh] 启动 LinkMind Compose stack ..."
docker compose -f docker-compose.yml up -d --build "$@"

echo "[up.sh] 正在等待健康检查..."
for i in {1..24}; do
    if curl -sSf http://localhost:8000/api/v1/health >/dev/null 2>&1 \
        && curl -sSf http://localhost:${FRONTEND_PORT:-8080}/healthz >/dev/null 2>&1; then
        break
    fi
    sleep 2
done

echo ""
echo "=== 启动完成 ==="
docker compose -f docker-compose.yml ps
echo ""
echo "  前端  : http://localhost:${FRONTEND_PORT:-8080}"
echo "  后端  : http://localhost:8000/api/v1"
echo "  健康检查:"
curl -s http://localhost:8000/api/v1/health
echo ""
