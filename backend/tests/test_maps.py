"""知识地图模块 C 契约与业务规则测试（C-1～C-8）。"""

from uuid import uuid4


def _tree_node(name, children=None, props=None):
    return {
        "name": name,
        "props": props or [],
        "children": children or [],
    }


async def test_map_crud_and_pagination(client, map_id):
    # C-2 重名拦截
    r = await client.post("/api/v1/maps", json={"title": "测试地图"})
    assert r.json()["code"] == 400

    # C-1 列表 + keyword + 分页
    r = await client.get("/api/v1/maps", params={"keyword": "测试", "page": 1, "page_size": 10})
    d = r.json()["data"]
    assert d["total"] == 1
    assert d["items"][0]["node_count"] == 0

    # C-3 更新
    r = await client.put(f"/api/v1/maps/{map_id}", json={"desc": "新描述"})
    assert r.json()["data"]["desc"] == "新描述"

    # C-3 绑定不存在的仓库
    r = await client.put(f"/api/v1/maps/{map_id}", json={"repo": {"id": str(uuid4())}})
    assert r.json()["code"] == 404

    # C-4 删除后再取 → 404
    r = await client.delete(f"/api/v1/maps/{map_id}")
    assert r.json()["data"]["removed"] is True
    r = await client.get(f"/api/v1/maps/{map_id}/tree")
    assert r.json()["code"] == 404


async def test_tree_roundtrip(client, map_id):
    node_id = str(uuid4())
    prop_id = str(uuid4())
    nodes = [
        {
            "id": node_id,
            "name": "前端",
            "props": [
                {
                    "prop_id": prop_id,
                    "label": "选型",
                    "note": {"c": "React", "t": ["技术"], "r": "备注"},
                }
            ],
            "children": [_tree_node("组件")],
        },
        _tree_node("后端"),
    ]

    # C-6 整树保存
    r = await client.put(f"/api/v1/maps/{map_id}/tree", json={"nodes": nodes})
    d = r.json()["data"]
    assert len(d["nodes"]) == 2
    assert d["nodes"][0]["id"] == node_id
    assert d["nodes"][0]["children"][0]["name"] == "组件"
    assert d["nodes"][0]["props"][0]["prop_id"] == prop_id

    # C-5 读回一致
    r = await client.get(f"/api/v1/maps/{map_id}/tree")
    assert r.json()["data"]["nodes"][0]["id"] == node_id

    # C-6 同级重名拦截
    r = await client.put(
        f"/api/v1/maps/{map_id}/tree",
        json={"nodes": [_tree_node("前端"), _tree_node("前端")]},
    )
    assert r.json()["code"] == 400

    # 再次保存：保留传入 id（幂等）
    r = await client.put(
        f"/api/v1/maps/{map_id}/tree",
        json={"nodes": [{"id": node_id, "name": "前端", "props": [], "children": []}]},
    )
    assert r.json()["data"]["nodes"][0]["id"] == node_id


async def test_map_level_props_isolated(client, map_id):
    # 地图级属性（ROOT）在整树保存后保持不变
    r = await client.post(
        f"/api/v1/maps/{map_id}/nodes/ROOT/props",
        json={"label": "根属性", "note": {"c": "", "t": [], "r": ""}},
    )
    assert r.status_code == 200

    r = await client.put(f"/api/v1/maps/{map_id}/tree", json={"nodes": [_tree_node("n1")]})
    d = r.json()["data"]
    assert len(d["props"]) == 1 and d["props"][0]["label"] == "根属性"
    assert len(d["nodes"]) == 1


async def test_import_from_fs_and_duplicate(client, knowledge_root):
    # C-7 目录导入（fs/tree → 树落库）
    r = await client.post("/api/v1/maps/import", json={"path": "产品研发"})
    assert r.status_code == 200
    d = r.json()["data"]
    # 根目录名即脑图根节点：根目录直属 md 挂到 props，子目录挂到 nodes（不再重复生成同名节点）
    assert d["title"] == "产品研发"
    doc_props = [p for p in d["props"] if p["doc"]]
    assert doc_props and doc_props[0]["path"] == "产品研发/需求.md"
    assert [n["name"] for n in d["nodes"]] == ["架构"]

    # 同名地图拒绝重复导入
    r = await client.post("/api/v1/maps/import", json={"path": "产品研发"})
    assert r.json()["code"] == 400

    # 直接提交 TreeMap（必须 mode='db'，fs 模式只接受目录导入）
    r = await client.post(
        "/api/v1/maps/import",
        json={"mode": "db", "title": "直传地图", "nodes": [_tree_node("n1")]},
    )
    assert r.json()["data"]["title"] == "直传地图"

    # 缺少来源 → 422
    r = await client.post("/api/v1/maps/import", json={})
    assert r.json()["code"] == 422


async def test_switch_db_to_fs_writes_directory(client, knowledge_root, monkeypatch, tmp_path):
    """C-16：DB真源 → 磁盘真源，在 KNOWLEDGE_ROOT 下生成同名目录与 md 文档。"""
    # 备份目录默认固定在容器 /app/backup，测试环境改为临时目录
    backup = tmp_path / "backup"
    backup.mkdir()
    monkeypatch.setattr(
        "app.api.v1.fs.service._backup_dir", lambda: backup
    )
    r = await client.post("/api/v1/maps", json={"title": "架构师", "desc": ""})
    map_id = r.json()["data"]["id"]
    await client.post(
        f"/api/v1/maps/{map_id}/nodes/ROOT/props",
        json={"label": "根文档", "note": {"c": "# 根\n", "t": [], "r": ""}},
    )
    r = await client.post(
        f"/api/v1/maps/{map_id}/nodes", json={"parent_id": "ROOT", "name": "章节A"}
    )
    node_id = r.json()["data"]["id"]
    await client.post(
        f"/api/v1/maps/{map_id}/nodes/{node_id}/props",
        json={"label": "章节文档", "note": {"c": "# 章节\n", "t": [], "r": ""}},
    )

    r = await client.post(f"/api/v1/maps/{map_id}/overwrite-fs?confirm=true")
    d = r.json()["data"]
    assert d["mode"] == "fs"
    assert d["title"] == "架构师"
    assert d["fs_path"] == "架构师"
    # 磁盘目录与文档按 DB 树生成
    assert (knowledge_root / "架构师" / "根文档.md").read_text(encoding="utf-8") == "# 根\n"
    assert (knowledge_root / "架构师" / "章节A" / "章节文档.md").exists()
    # 根目录即根节点：根文档挂 props，子目录挂 nodes
    assert [p["label"] for p in d["props"]] == ["根文档"]
    assert [n["name"] for n in d["nodes"]] == ["章节A"]


async def test_switch_fs_to_db_overwrites_database(client, knowledge_root, monkeypatch, tmp_path):
    """C-17：磁盘真源 → DB真源，磁盘目录结构与文档覆盖数据库。"""
    backup = tmp_path / "backup"
    backup.mkdir()
    monkeypatch.setattr(
        "app.api.v1.fs.service._backup_dir", lambda: backup
    )
    r = await client.post("/api/v1/maps/import", json={"path": "产品研发"})
    map_id = r.json()["data"]["id"]

    r = await client.post(f"/api/v1/maps/{map_id}/sync-to-db")
    d = r.json()["data"]
    assert d["mode"] == "db"
    assert [p["label"] for p in d["props"]] == ["需求"]
    assert [n["name"] for n in d["nodes"]] == ["架构"]
    assert [p["label"] for p in d["nodes"][0]["props"]] == ["设计"]


async def test_delete_db_map_moves_to_trash_and_purge(client, map_id):
    """C-4/C-20/C-21：DB 地图删除 → 回收站 → 永久删除；同名标题可复用。"""
    r = await client.delete(f"/api/v1/maps/{map_id}")
    assert r.json()["code"] == 200

    # 已删除地图不在正常列表，但出现在回收站
    r = await client.get("/api/v1/maps")
    assert map_id not in [i["id"] for i in r.json()["data"]["items"]]
    r = await client.get("/api/v1/maps/trash")
    trash = r.json()["data"]
    assert [i["id"] for i in trash] == [map_id]
    assert trash[0]["deleted_at"] is not None

    # 软删除后标题唯一约束只作用于未删除行：可重新创建同名地图
    r = await client.post("/api/v1/maps", json={"title": "测试地图", "desc": ""})
    assert r.json()["code"] == 200

    # 回收站永久删除 → 记录消失
    r = await client.delete(f"/api/v1/maps/{map_id}/purge")
    assert r.json()["data"]["removed"] is True
    r = await client.get("/api/v1/maps/trash")
    assert r.json()["data"] == []


async def test_delete_fs_map_syncs_then_removes_disk(
    client, knowledge_root, monkeypatch, tmp_path
):
    """fs 删除：先同步到 DB（保留无效数据记录），标记无效，再删除磁盘目录。"""
    backup = tmp_path / "backup"
    backup.mkdir()
    monkeypatch.setattr("app.api.v1.fs.service._backup_dir", lambda: backup)

    r = await client.post("/api/v1/maps/import", json={"path": "产品研发"})
    map_id = r.json()["data"]["id"]

    r = await client.delete(f"/api/v1/maps/{map_id}")
    assert r.json()["code"] == 200
    # 磁盘目录与文件已删除
    assert not (knowledge_root / "产品研发").exists()

    # 回收站记录保留同步后的节点/文档计数
    r = await client.get("/api/v1/maps/trash")
    item = next(i for i in r.json()["data"] if i["id"] == map_id)
    assert item["title"] == "产品研发"
    assert item["mode"] == "db"
    assert item["node_count"] >= 1
    assert item["prop_count"] >= 2

    # 已删除地图不能再打开
    r = await client.get(f"/api/v1/maps/{map_id}/tree")
    assert r.json()["code"] == 404

    # 永久删除后回收站清空
    r = await client.delete(f"/api/v1/maps/{map_id}/purge")
    assert r.json()["code"] == 200
    r = await client.get("/api/v1/maps/trash")
    assert r.json()["data"] == []


async def test_restore_db_map_from_trash(client, map_id):
    """C-22：从回收站取消删除 DB 地图。"""
    r = await client.delete(f"/api/v1/maps/{map_id}")
    assert r.json()["code"] == 200

    # 从回收站打开（allow_deleted=true 可读）
    r = await client.get(f"/api/v1/maps/{map_id}/tree?allow_deleted=1")
    assert r.json()["code"] == 200
    assert r.json()["data"]["title"] == "测试地图"

    # 取消删除 → 地图重新出现在正常列表，且可再次打开
    r = await client.post(f"/api/v1/maps/{map_id}/restore")
    assert r.json()["code"] == 200
    assert r.json()["data"]["mode"] == "db"
    r = await client.get(f"/api/v1/maps/{map_id}/tree")
    assert r.json()["code"] == 200
    # 回收站已清空
    r = await client.get("/api/v1/maps/trash")
    assert [i["id"] for i in r.json()["data"]] == []


async def test_restore_fs_map_rewrites_disk(client, knowledge_root, monkeypatch, tmp_path):
    """fs 地图删除后恢复：DB 无效数据重新写回磁盘目录。"""
    backup = tmp_path / "backup"
    backup.mkdir()
    monkeypatch.setattr("app.api.v1.fs.service._backup_dir", lambda: backup)

    r = await client.post("/api/v1/maps/import", json={"path": "产品研发"})
    map_id = r.json()["data"]["id"]
    await client.delete(f"/api/v1/maps/{map_id}")
    assert not (knowledge_root / "产品研发").exists()

    # 取消删除 → DB 树重写回磁盘目录
    r = await client.post(f"/api/v1/maps/{map_id}/restore")
    assert r.json()["code"] == 200
    assert (knowledge_root / "产品研发").is_dir()
    assert (knowledge_root / "产品研发" / "需求.md").exists()
    assert (knowledge_root / "产品研发" / "架构" / "设计.md").exists()

    # 恢复后的地图重新出现在正常列表且 mode=fs
    r = await client.get(f"/api/v1/maps/{map_id}/tree")
    assert r.json()["code"] == 200
    assert r.json()["data"]["mode"] == "fs"


async def test_export_maps(client, map_id):
    r = await client.get("/api/v1/maps/export")
    d = r.json()["data"]
    assert d["app"] == "linkmind"
    assert d["version"] == 1
    assert "exportedAt" in d
    assert len(d["maps"]) == 1
    assert d["maps"][0]["id"] == map_id


async def test_validation_error(client):
    r = await client.post("/api/v1/maps", json={"title": ""})
    assert r.json()["code"] == 422
