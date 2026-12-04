#!/usr/bin/env bash
# ============================================================================
# set_linkmind_env.sh  —— LinkMind 环境变量统一入口
# ============================================================================
#
# 作用：
#   1) 清除宿主机上可能污染 LinkMind Compose 的同名环境变量（最常见的是
#      从 nacos / gitlab / 其他项目带过来的 POSTGRES_USER=nacos、
#      FRONTEND_PORT=80 等）。Compose `${VAR:-default}` 解析时，**进程
#      环境变量优先级高于 .env 文件**，所以污染变量会把 deploy/.env 里
#      的值完全覆盖，导致后端 DATABASE_URL 拼成
#      postgresql+asyncpg://nacos:nacos@postgres:5432/nacos 这种错误串、
#      前端端口被改成 80。
#   2) 从 deploy/.env 读取 LinkMind 自己的一套变量并导出。
#
# 用法（两种模式自动兼容）：
#
#   模式 A：子进程执行（脚本退出后当前 shell 不变）
#       bash deploy/set_linkmind_env.sh
#     这种模式适合配合 bash -c 链式调用，例如：
#       bash -c 'source deploy/set_linkmind_env.sh; docker compose up -d'
#
#   模式 B：在当前 shell 生效（**需要 source**）
#       source deploy/set_linkmind_env.sh
#       # 或：. deploy/set_linkmind_env.sh
#     这样后续直接运行 `docker compose up -d` 就会拿到干净的变量集。
#     脚本会打印一行提示，明确说明是在哪个模式下运行的。
#
#   模式 C：在 up.sh / down.sh 内被 source（当前场景）
#       # 子脚本里一行搞定：
#       source "$(dirname "$0")/set_linkmind_env.sh"
#
# 设计原则（经验 265811 抽象）：
#   - 只做静态变量处理，不引入运行期依赖校验；校验留给消费方
#   - 污染清单和 .env 变量清单**集中维护**，避免 up.sh / down.sh 漂移
#   - 脚本位置不假设当前 PWD；始终以"脚本自身所在目录/deploy"为根
# ============================================================================

# ---- 1. 定位 deploy 目录（以脚本自身为锚点，不依赖调用方 PWD） ----
_LINKMIND_DEPLOY_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
_LINKMIND_ENV_FILE="$_LINKMIND_DEPLOY_DIR/.env"

# ---- 2. 判断当前是 source 模式还是子进程模式 ----
# 经验：BASH_SOURCE[0] == $0 时是"脚本直接运行"（子进程模式），
#       不相等时是被 source（当前 shell 模式）。
#       POSIX sh 不支持 BASH_SOURCE，所以 shebang 必须固定为 bash。
if [[ "${BASH_SOURCE[0]}" == "${0}" ]]; then
    _LINKMIND_SOURCED=0
else
    _LINKMIND_SOURCED=1
fi

# ---- 3. 清除所有可能污染 LinkMind 的宿主环境变量 ----
# 清单按"可能与常见项目名冲突的前缀"分组：
#   - POSTGRES_*  / DATABASE_* / DB_*  → 各类数据库客户端/服务端
#   - NEO4J_*                         → 图数据库
#   - FRONTEND_PORT                   → 前端端口（最容易被覆盖）
#   - JWT_SECRET / JWT_*              → 鉴权配置
#   - GIT_*                           → Git 作者/提交/工程目录配置（可能在全局 profile）
#   - KNOWLEDGE_/AIPAAS_/DEMO_        → 挂载目录配置
#   - COMPOSE_*                       → 防止外部指定的 env 文件/项目目录改变解析结果
# 注意：这里只 unset 掉"和 LinkMind 相关的变量"，不动其他应用的变量。
unset \
    POSTGRES_USER POSTGRES_PASSWORD POSTGRES_DB POSTGRES_HOST \
    POSTGRES_PORT POSTGRES_URL POSTGRES_DSN POSTGRES_HOST_POST \
    POSTGRES_SSLMODE POSTGRES_CONNECT_TIMEOUT \
    FRONTEND_PORT \
    DATABASE_URL DATABASE_DSN DB_HOST DB_PORT DB_USER DB_PASSWORD DB_NAME \
    DB_POOL_SIZE DB_MAX_OVERFLOW \
    NEO4J_URI NEO4J_USER NEO4J_PASSWORD \
    JWT_SECRET JWT_ALGORITHM JWT_EXPIRE_MINUTES \
    ALLOW_ANONYMOUS CORS_ORIGINS SECRET_KEY \
    GIT_AUTHOR_NAME GIT_AUTHOR_EMAIL GIT_OPERATION_TIMEOUT GIT_MAX_FILE_BYTES \
    GIT_PROJECT_ROOT GIT_PROJECT_PARENT_ROOT GIT_PROJECT_HOST_PATH GIT_PROJECT_MOUNT_PATH \
    KNOWLEDGE_ROOT KNOWLEDGE_HOST_PATH KNOWLEDGE_MOUNT_PATH \
    AIPAAS_HOST_PATH AIPAAS_MOUNT_PATH \
    FS_BROWSE_ROOTS PYTHONUNBUFFERED \
    COMPOSE_ENV_FILES COMPOSE_PROJECT_DIRECTORY

# ---- 4. 加载 LinkMind 自己的 .env ----
if [[ ! -f "$_LINKMIND_ENV_FILE" ]]; then
    echo "[set_linkmind_env] 未找到 $_LINKMIND_ENV_FILE，请先：" >&2
    echo "    cp $_LINKMIND_DEPLOY_DIR/.env.example $_LINKMIND_ENV_FILE" >&2
    echo "    # 然后按环境修改 SECRET_KEY / CORS_ORIGINS 等" >&2
    return 1 2>/dev/null || exit 1   # source 模式用 return，子进程用 exit
fi

# `set -a` 让后续的赋值自动 export；source 后 `set +a` 关闭
set -a
# shellcheck disable=SC1090
source "$_LINKMIND_ENV_FILE"
set +a

# ---- 5. 清理临时私有变量（只污染当前脚本/shell 的 namespace） ----
# 保留 _LINKMIND_SOURCED 在 source 模式下有用；其他都清掉。
unset _LINKMIND_DEPLOY_DIR _LINKMIND_ENV_FILE

# ---- 6. 状态回显（source 模式打印到 stderr，不污染 stdout） ----
if [[ "$_LINKMIND_SOURCED" -eq 1 ]]; then
    echo "[set_linkmind_env] ✓ 已在当前 shell 清除宿主环境污染并加载 deploy/.env" >&2
    echo "                   DATABASE_URL = ${DATABASE_URL:-<unset>}" >&2
    echo "                   FRONTEND_PORT = ${FRONTEND_PORT:-<unset>}" >&2
    echo "                   GIT_PROJECT_ROOT = ${GIT_PROJECT_ROOT:-<unset>}" >&2
else
    echo "[set_linkmind_env] ✓ 子进程模式：环境污染已清除，.env 变量已加载" >&2
    echo "                   （子进程退出后，这些变更不会保留到调用方 shell）" >&2
fi
unset _LINKMIND_SOURCED
