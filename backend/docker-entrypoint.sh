#!/bin/sh
# 宿主机 ~/.ssh 以只读方式挂载到 /mnt/host-ssh。
# 不能直接挂到 /root/.ssh：bind mount 保留宿主机 uid/gid，而容器内 git/ssh 以 root 运行，
# OpenSSH 会因 "Bad owner or permissions on /root/.ssh/config" 拒绝读取配置。
# 因此启动时复制一份并修正属主与权限。
set -e

if [ -d /mnt/host-ssh ]; then
  mkdir -p /root/.ssh
  cp -a /mnt/host-ssh/. /root/.ssh/
  chown -R root:root /root/.ssh
  chmod 700 /root/.ssh
  if [ -f /root/.ssh/config ]; then
    chmod 600 /root/.ssh/config
  fi
  find /root/.ssh -maxdepth 1 -type f -name 'id_*' ! -name '*.pub' -exec chmod 600 {} \;
fi

# 数据库未就绪时跳过迁移，服务降级启动
python -m alembic upgrade head || true
exec uvicorn app.main:app --host 0.0.0.0 --port 8000
