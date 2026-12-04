/**
 * 当前工程 Git 管理 API（/api/v1/git/project/*）。
 *
 * 与 `api.ts` 中「知识仓库注册表」接口并存：
 * - 知识仓库：/git/repos/*，用于脑图导入与徽标；
 * - 当前工程：/git/project/*，直接操作 LinkMind 工程目录。
 */
import { json, request } from '@/utils/http';
import type { ApiResult } from '@/utils/http';
import type {
  GitBranches,
  GitDiff,
  GitProjectAction,
  GitProjectDetect,
  GitProjectInitPayload,
  GitProjectStatus,
  ResolveStrategy,
} from './types';

export interface GitRemoteTestResult {
  ok: boolean;
  message: string;
  heads: number;
}

export const projectGitApi = {
  detect(): Promise<ApiResult<GitProjectDetect>> {
    return request<GitProjectDetect>('/git/project/detect');
  },

  status(): Promise<ApiResult<GitProjectStatus>> {
    return request<GitProjectStatus>('/git/project/status');
  },

  init(payload: GitProjectInitPayload): Promise<ApiResult<GitProjectAction>> {
    return request<GitProjectAction>('/git/project/init', json('POST', payload));
  },

  setRemote(url: string): Promise<ApiResult<GitProjectAction>> {
    return request<GitProjectAction>('/git/project/remote', json('PUT', { url }));
  },

  testRemote(): Promise<ApiResult<GitRemoteTestResult>> {
    return request<GitRemoteTestResult>('/git/project/remote/test', json('POST'));
  },

  branches(): Promise<ApiResult<GitBranches>> {
    return request<GitBranches>('/git/project/branches');
  },

  createBranch(name: string, base?: string): Promise<ApiResult<GitProjectAction>> {
    return request<GitProjectAction>('/git/project/branches', json('POST', { name, base }));
  },

  switchBranch(name: string): Promise<ApiResult<GitProjectAction>> {
    return request<GitProjectAction>(
      '/git/project/branches/switch',
      json('POST', { name }),
    );
  },

  mergeBranch(name: string): Promise<ApiResult<GitProjectAction>> {
    return request<GitProjectAction>(
      '/git/project/branches/merge',
      json('POST', { name }),
    );
  },

  deleteBranch(name: string): Promise<ApiResult<GitProjectAction>> {
    return request<GitProjectAction>(
      '/git/project/branches/delete',
      json('POST', { name }),
    );
  },

  stage(paths: string[]): Promise<ApiResult<GitProjectAction>> {
    return request<GitProjectAction>('/git/project/stage', json('POST', { paths }));
  },

  unstage(paths: string[]): Promise<ApiResult<GitProjectAction>> {
    return request<GitProjectAction>('/git/project/unstage', json('POST', { paths }));
  },

  commit(
    message: string,
    paths: string[] | null,
    all: boolean,
  ): Promise<ApiResult<GitProjectAction>> {
    return request<GitProjectAction>(
      '/git/project/commit',
      json('POST', { message, paths, all }),
    );
  },

  fetch(): Promise<ApiResult<GitProjectAction>> {
    return request<GitProjectAction>('/git/project/fetch', json('POST'));
  },

  pull(): Promise<ApiResult<GitProjectAction>> {
    return request<GitProjectAction>('/git/project/pull', json('POST'));
  },

  push(): Promise<ApiResult<GitProjectAction>> {
    return request<GitProjectAction>('/git/project/push', json('POST'));
  },

  diff(path: string, staged = false): Promise<ApiResult<GitDiff>> {
    const qs = new URLSearchParams({ path, staged: String(staged) });
    return request<GitDiff>(`/git/project/diff?${qs.toString()}`);
  },

  resolveConflict(
    path: string,
    strategy: ResolveStrategy,
    content?: string,
  ): Promise<ApiResult<GitProjectAction>> {
    return request<GitProjectAction>(
      '/git/project/conflicts/resolve',
      json('POST', { path, strategy, content }),
    );
  },

  continueMerge(): Promise<ApiResult<GitProjectAction>> {
    return request<GitProjectAction>('/git/project/merge/continue', json('POST'));
  },

  abortMerge(): Promise<ApiResult<GitProjectAction>> {
    return request<GitProjectAction>('/git/project/merge/abort', json('POST'));
  },
};
