FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

# Git 能力依赖 git CLI；推送 HTTPS/SSH 远端需要 ca-certificates / openssh-client
RUN apt-get update \
    && apt-get install -y --no-install-recommends git openssh-client ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && git config --system --add safe.directory '*'

WORKDIR /app

# 先安装依赖（pyproject 已声明 packages = []，仅用于依赖安装），利用构建缓存
COPY pyproject.toml README.md ./
COPY alembic.ini ./
COPY alembic ./alembic
RUN pip install --no-cache-dir --upgrade pip \
    && pip install --no-cache-dir "alembic>=1.14.0" "pyjwt>=2.9.0" \
    && pip install --no-cache-dir .

COPY app ./app
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

# 启动脚本先修正挂载进来的 SSH 配置属主，再执行迁移并启动服务
CMD ["sh", "/usr/local/bin/docker-entrypoint.sh"]
