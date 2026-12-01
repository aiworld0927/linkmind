"""文件系统 REST API（B-1 GET /fs/dirs、B-2 GET /fs/tree、F-3 GET /docs/content、新增 PUT /docs/write）。"""

from fastapi import APIRouter, Body, Depends, Query

from app.api.v1.fs.schemas import DocContentOut, DocWriteIn, FsDirListingOut, FsTreeNodeOut
from app.api.v1.fs.service import directory_tree, doc_content, list_dirs, write_doc_content
from app.core.deps import get_current_user
from app.core.response import ApiResponse, ok

fs_router = APIRouter(tags=["Filesystem"])


@fs_router.get("/fs/dirs", response_model=ApiResponse[FsDirListingOut])
async def list_directories(
    path: str = Query("", description="相对浏览根目录的路径，空串表示根目录"),
    root: str | None = Query(
        None,
        description="浏览根目录的绝对路径；缺省为 KNOWLEDGE_ROOT，可用于浏览其他服务器目录",
    ),
    _user=Depends(get_current_user),
):
    """B-1 列出子目录（目录浏览 + 导入弹窗用）。

    默认浏览 KNOWLEDGE_ROOT；传 root=<绝对路径> 可切换浏览根（导入弹窗的
    「选择根目录」能力），返回的 root 字段回传实际使用的绝对路径。
    """
    return ok(await list_dirs(path, root))


@fs_router.get("/fs/tree", response_model=ApiResponse[FsTreeNodeOut])
async def directory_tree_endpoint(
    path: str = Query("", description="相对 KNOWLEDGE_ROOT 的路径或服务器绝对路径"),
    _user=Depends(get_current_user),
):
    """B-2 扫描目录生成知识树（fs 模式脑图直接用它构造节点）。"""
    return ok(await directory_tree(path))


@fs_router.get("/docs/content", response_model=ApiResponse[DocContentOut])
async def document_content(
    path: str = Query(..., description="文档相对路径或服务器绝对路径"),
    _user=Depends(get_current_user),
):
    """F-3 读取文档全文（fs 模式笔记页按需读盘）。"""
    return ok(await doc_content(path))


@fs_router.put("/docs/write", response_model=ApiResponse[dict])
async def document_write(
    path: str = Query(..., description="文档相对路径或服务器绝对路径"),
    payload: DocWriteIn = Body(...),
    _user=Depends(get_current_user),
):
    """PUT /docs/write：覆盖写 md 文档（fs 模式笔记保存）。

    路径解析由后端 fs/service._resolve_file 做：
      - 相对路径落在 KNOWLEDGE_ROOT 内，绝对路径需通过 FS_BROWSE_ROOTS 白名单（若配置）
      - 必须是已存在文件（touch_md 创建）
    写入是覆盖式（无追加语义）。
    """
    await write_doc_content(path, payload.content or "")
    return ok({"path": path}, msg="已保存")
