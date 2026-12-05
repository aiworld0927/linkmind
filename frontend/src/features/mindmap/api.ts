/**
 * 模块 C/D/E/F：知识地图、节点、属性、笔记的服务端 API。
 * 契约见 docs/15_API接口列表.md。所有写操作均由后端落库，前端只做本地缓存刷新。
 */
import type { NotePayload, TreeNode, TreeNodeProp, TreeMap } from '@/types';
import { json, request } from '@/utils/http';
import type { ApiResult, Page } from '@/utils/http';

/** C-1 列表项（带节点/属性聚合计数） */
export interface ImportTextPayload {
  /** 大纲文本（UTF-8）；支持缩进大纲 / Markdown 列表 / Markdown 标题 */
  content: string;
  /** 地图名称；缺省由后端取第一行 */
  title?: string | undefined;
  desc?: string | undefined;
}

export interface MapSummary {
  id: string;
  title: string;
  desc: string;
  node_count: number;
  prop_count: number;
  repo: { id: string; name: string } | null;
  /** 数据源模式：fs=磁盘真源 / db=DB 真源 */
  mode?: 'fs' | 'db';
  /** fs 模式绑定的磁盘目录 */
  fs_path?: string | null;
}

/** 回收站地图（C-20） */
export interface TrashMapSummary {
  id: string;
  title: string;
  desc?: string | null;
  node_count: number;
  prop_count: number;
  /** 数据源模式：fs=磁盘真源 / db=DB 真源 */
  mode?: 'fs' | 'db';
  fs_path?: string | null;
  /** 软删除时间（ISO 8601） */
  deleted_at: string | null;
}

/** F-1 笔记详情 */
export interface NoteDetail {
  label: string;
  node_path: string;
  content: string;
  tags: string[];
  remark: string;
  doc: boolean;
  doc_path: string | null;
}

export interface ImportMapPayload {
  /** 目录相对 KNOWLEDGE_ROOT 的路径（空串 = 根目录，根目录不可导入） */
  path: string;
  /**
   * 数据源模式：
   *  - fs（默认）：磁盘真源，只注册目录；标题强制 = 目录名
   *  - db：DB 真源，扫目录全落库
   */
  mode?: 'fs' | 'db';
  /** 可选：绑定知识仓库（Git 功能为可选项，默认不绑定） */
  repo_id?: string;
  title?: string;
  desc?: string;
  /** 目录含 >500 个 md 时的强制导入标记（后端返回 400 后由用户确认再置 true 重试） */
  force?: boolean;
}

export interface ImportGitPayload {
  /** Git 仓库地址（http/https/ssh/git） */
  url: string;
  /** 分支；留空使用默认分支 */
  branch?: string | null;
  /** 导入后的目录名；留空从仓库地址推导 */
  name?: string | null;
  desc?: string;
}

export const mindmapApi = {
  /** C-1 地图列表（分页） */
  listMaps(page = 1, pageSize = 100, keyword?: string): Promise<ApiResult<Page<MapSummary>>> {
    const qs = new URLSearchParams({ page: String(page), page_size: String(pageSize) });
    if (keyword) qs.set('keyword', keyword);
    return request<Page<MapSummary>>(`/maps?${qs.toString()}`);
  },

  /** C-2 创建地图 */
  createMap(title: string, desc = ''): Promise<ApiResult<TreeMap>> {
    return request<TreeMap>('/maps', json('POST', { title, desc }));
  },

  /** C-3 更新地图元信息 */
  updateMap(
    mapId: string,
    patch: { title?: string; desc?: string; repo?: { id: string; name?: string } | null },
  ): Promise<ApiResult<TreeMap>> {
    return request<TreeMap>(`/maps/${mapId}`, json('PUT', patch));
  },

  /** C-4 删除地图（软删除 → 移入回收站；按模式先处理磁盘/数据库） */
  deleteMap(mapId: string): Promise<ApiResult<unknown>> {
    return request<unknown>(`/maps/${mapId}`, json('DELETE'));
  },

  /** C-20 回收站地图列表 */
  listTrash(): Promise<ApiResult<TrashMapSummary[]>> {
    return request<TrashMapSummary[]>('/maps/trash');
  },

  /** C-21 永久删除回收站中的地图（物理清理 DB 无效数据） */
  purgeMap(mapId: string): Promise<ApiResult<unknown>> {
    return request<unknown>(`/maps/${mapId}/purge`, json('DELETE'));
  },

  /** C-22 回收站「取消删除」：恢复软删除标记；fs 模式会把 DB 数据重新写回磁盘目录 */
  restoreMap(mapId: string): Promise<ApiResult<TreeMap>> {
    return request<TreeMap>(`/maps/${mapId}/restore`, json('POST'));
  },

  /** C-5 读取整棵树；allow_deleted=true 时允许读取回收站中的软删除地图（只读） */
  getTree(mapId: string, allow_deleted = false): Promise<ApiResult<TreeMap>> {
    const qs = allow_deleted ? '?allow_deleted=1' : '';
    return request<TreeMap>(`/maps/${mapId}/tree${qs}`);
  },

  /** C-6 整树保存（画布批量操作通道） */
  saveTree(mapId: string, nodes: TreeNode[]): Promise<ApiResult<TreeMap>> {
    return request<TreeMap>(`/maps/${mapId}/tree`, json('PUT', { nodes }));
  },

  /** C-7 目录导入（后端扫描并落库） */
  importMap(payload: ImportMapPayload): Promise<ApiResult<TreeMap>> {
    const { force, ...body } = payload;
    const qs = force ? '?force=1' : '';
    return request<TreeMap>(`/maps/import${qs}`, json('POST', body));
  },

  /** C-23 从 Git 地址克隆到知识库并注册为磁盘真源地图 */
  importGit(payload: ImportGitPayload): Promise<ApiResult<TreeMap>> {
    return request<TreeMap>('/maps/import-git', json('POST', payload));
  },

  /**
   * C-18 TXT 大纲文本导入：
   * 支持缩进大纲 / Markdown 列表 / Markdown 标题（解析在后端 text_import.py）。
   * 生成的是 DB 真源地图（nodes/props 落库）。
   */
  importText(payload: ImportTextPayload): Promise<ApiResult<TreeMap>> {
    return request<TreeMap>('/maps/import-text', json('POST', payload));
  },

  /**
   * C-19 用 TXT 大纲整体替换地图结构（仅 DB 真源地图）。
   * 文本格式与 C-18 相同：第一行 = 地图名称（根节点）。
   */
  updateOutline(mapId: string, payload: ImportTextPayload): Promise<ApiResult<TreeMap>> {
    return request<TreeMap>(`/maps/${mapId}/outline`, json('PUT', payload));
  },

  /**
   * C-16 DB真源 → 磁盘真源：把数据库树写回磁盘目录并切换模式。
   * 未绑定 fs_path 的地图会在 KNOWLEDGE_ROOT（宿主 KNOWLEDGE_HOST_PATH）下按地图名新建目录。
   * 覆盖磁盘是破坏性操作，后端要求 confirm=true（前端已通过二次确认弹窗保证）。
   */
  overwriteFs(mapId: string): Promise<ApiResult<TreeMap>> {
    return request<TreeMap>(`/maps/${mapId}/overwrite-fs?confirm=true`, json('POST'));
  },

  /**
   * C-17 磁盘真源 → DB真源：扫描绑定目录，用磁盘目录结构与文档覆盖数据库并切换模式。
   */
  syncToDb(mapId: string, force = false): Promise<ApiResult<TreeMap>> {
    return request<TreeMap>(
      `/maps/${mapId}/sync-to-db${force ? '?force=1' : ''}`,
      json('POST'),
    );
  },

  /** C-8 导出全部地图 */
  exportMaps(): Promise<ApiResult<unknown>> {
    return request<unknown>('/maps/export');
  },

  /** D-1 新增子节点 */
  createNode(mapId: string, parentId: string, name: string): Promise<ApiResult<TreeNode>> {
    return request<TreeNode>(
      `/maps/${mapId}/nodes`,
      json('POST', { parent_id: parentId, name }),
    );
  },

  /** D-2 重命名节点；nodeId='ROOT' 返回整张地图 */
  renameNode(
    mapId: string,
    nodeId: string,
    name: string,
  ): Promise<ApiResult<TreeNode | TreeMap>> {
    return request<TreeNode | TreeMap>(
      `/maps/${mapId}/nodes/${nodeId}`,
      json('PUT', { name }),
    );
  },

  /** D-3 删除节点 */
  deleteNode(mapId: string, nodeId: string): Promise<ApiResult<unknown>> {
    return request<unknown>(`/maps/${mapId}/nodes/${nodeId}`, json('DELETE'));
  },

  /** E-1 新增属性 */
  createProp(
    mapId: string,
    nodeId: string,
    payload: { label: string; note: NotePayload },
  ): Promise<ApiResult<TreeNodeProp>> {
    return request<TreeNodeProp>(
      `/maps/${mapId}/nodes/${nodeId}/props`,
      json('POST', payload),
    );
  },

  /** E-2 更新属性 */
  updateProp(
    mapId: string,
    nodeId: string,
    propId: string,
    payload: { label: string; note: NotePayload },
  ): Promise<ApiResult<TreeNodeProp>> {
    return request<TreeNodeProp>(
      `/maps/${mapId}/nodes/${nodeId}/props/${propId}`,
      json('PUT', payload),
    );
  },

  /** E-3 删除属性 */
  deleteProp(mapId: string, nodeId: string, propId: string): Promise<ApiResult<unknown>> {
    return request<unknown>(
      `/maps/${mapId}/nodes/${nodeId}/props/${propId}`,
      json('DELETE'),
    );
  },

  /** F-1 读取笔记 */
  getNote(mapId: string, nodeId: string, propId: string): Promise<ApiResult<NoteDetail>> {
    return request<NoteDetail>(`/maps/${mapId}/nodes/${nodeId}/props/${propId}/note`);
  },

  /** F-2 保存笔记（content 全文 + tags/remark） */
  updateNote(
    mapId: string,
    nodeId: string,
    propId: string,
    payload: { content: string; tags?: string[]; remark?: string },
  ): Promise<ApiResult<TreeNodeProp>> {
    return request<TreeNodeProp>(
      `/maps/${mapId}/nodes/${nodeId}/props/${propId}/note`,
      json('PUT', payload),
    );
  },
};
