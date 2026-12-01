"""fs 模式（磁盘真源）合成 id 编解码。

背景：fs 模式下节点/属性没有数据库主键，用"相对 KNOWLEDGE_ROOT 的路径"定位。
但路径里含 `/`，直接拼进 URL 路径参数会被路由截断（如
`PUT /maps/{id}/nodes/fs-node-甲/丙` 实际匹配不到 `{node_id}`）。
因此把路径做 base64url 编码后再拼前缀，保证 id 是"单段、URL 安全"的字符串。

格式：`{prefix}{base64url(rel_path)}`（去掉 `=` 填充）
  fs-dir-<b64>  目录（节点）
  fs-doc-<b64>  文档（属性）
"""

import base64

from app.core.constants import FS_DIR_PREFIX, FS_DOC_PREFIX, FS_NODE_PREFIX
from app.core.exceptions import BadRequestError

_ALL_PREFIXES = (FS_DIR_PREFIX, FS_DOC_PREFIX, FS_NODE_PREFIX)


def _b64e(text: str) -> str:
    return base64.urlsafe_b64encode(text.encode("utf-8")).decode("ascii").rstrip("=")


def _b64d(data: str) -> str:
    padded = data + "=" * (-len(data) % 4)
    try:
        return base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8")
    except Exception as exc:  # noqa: BLE001 - 非法 id 统一转业务错误
        raise BadRequestError(f"非法 fs 模式 id 编码: {data}") from exc


def encode_fs_id(prefix: str, rel_path: str) -> str:
    """相对路径 → URL 安全的合成 id。"""
    return f"{prefix}{_b64e(rel_path)}"


def decode_fs_id(value: str) -> tuple[str, str]:
    """合成 id → (prefix, 相对路径)；非法前缀抛 400。"""
    for prefix in _ALL_PREFIXES:
        if value.startswith(prefix):
            return prefix, _b64d(value[len(prefix):])
    raise BadRequestError(
        f"fs 模式下应为 {FS_DIR_PREFIX}/{FS_DOC_PREFIX} 前缀的合成 id，当前: {value}"
    )
