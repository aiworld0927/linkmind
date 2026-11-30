#!/usr/bin/env bash
# LinkMind 停止脚本（数据卷保留）
# 注意：只停容器、保留 pg-data/neo4j-data 等命名卷中的数据。
#       如需彻底清除，运行 ./down.sh --volumes（会丢失数据库数据！）

set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

# ---- 加载 LinkMind 专用环境变量（确保 compose 能正确匹配已创建的容器）----
# shellcheck disable=SC1091
source ./set_linkmind_env.sh

docker compose -f docker-compose.yml down "$@"
echo "[down.sh] 已停止 LinkMind stack${1:+（含 volumes）}"
