/**
 * 当前工程 Git 管理 API（/api/v1/git/project/*）。
 *
 * 与 `api.ts` 中「知识仓库注册表」接口并存：
 * - 知识仓库：/git/repos/*，用于脑图导入与徽标；
 * - 当前工程：/git/project/*，操作当前脑图绑定的磁盘目录。
 *
 * `createProjectGitApi(project)` 会把目录作为 `project` 查询参数带给后端，
 * 相对路径按知识库根目录解析，从而让 Git 管理跟随当前脑图项目。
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

function withProject(url: string, project?: string | null): string {
  if (!project) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}project=${encodeURIComponent(project)}`;
}

export function createProjectGitApi(project?: string | null) {
  const url = (path: string): string => withProject(path, project);

  return {
    detect(): Promise<ApiResult<GitProjectDetect>> {
      return request<GitProjectDetect>(url('/git/project/detect'));
    },

    status(): Promise<ApiResult<GitProjectStatus>> {
      return request<GitProjectStatus>(url('/git/project/status'));
    },

    init(payload: GitProjectInitPayload): Promise<ApiResult<GitProjectAction>> {
      return request<GitProjectAction>(url('/git/project/init'), json('POST', payload));
    },

    setRemote(remoteUrl: string): Promise<ApiResult<GitProjectAction>> {
      return request<GitProjectAction>(url('/git/project/remote'), json('PUT', { url: remoteUrl }));
    },

    testRemote(): Promise<ApiResult<GitRemoteTestResult>> {
      return request<GitRemoteTestResult>(url('/git/project/remote/test'), json('POST'));
    },

    branches(): Promise<ApiResult<GitBranches>> {
      return request<GitBranches>(url('/git/project/branches'));
    },

    createBranch(
      name: string,
      base?: string,
      checkout = true,
    ): Promise<ApiResult<GitProjectAction>> {
      return request<GitProjectAction>(
        url('/git/project/branches'),
        json('POST', { name, base, checkout }),
      );
    },

    switchBranch(name: string): Promise<ApiResult<GitProjectAction>> {
      return request<GitProjectAction>(
        url('/git/project/branches/switch'),
        json('POST', { name }),
      );
    },

    mergeBranch(name: string): Promise<ApiResult<GitProjectAction>> {
      return request<GitProjectAction>(
        url('/git/project/branches/merge'),
        json('POST', { name }),
      );
    },

    deleteBranch(name: string): Promise<ApiResult<GitProjectAction>> {
      return request<GitProjectAction>(
        url('/git/project/branches/delete'),
        json('POST', { name }),
      );
    },

    stage(paths: string[]): Promise<ApiResult<GitProjectAction>> {
      return request<GitProjectAction>(url('/git/project/stage'), json('POST', { paths }));
    },

    unstage(paths: string[]): Promise<ApiResult<GitProjectAction>> {
      return request<GitProjectAction>(url('/git/project/unstage'), json('POST', { paths }));
    },

    commit(
      message: string,
      paths: string[] | null,
      all: boolean,
    ): Promise<ApiResult<GitProjectAction>> {
      return request<GitProjectAction>(
        url('/git/project/commit'),
        json('POST', { message, paths, all }),
      );
    },

    fetch(): Promise<ApiResult<GitProjectAction>> {
      return request<GitProjectAction>(url('/git/project/fetch'), json('POST'));
    },

    pull(): Promise<ApiResult<GitProjectAction>> {
      return request<GitProjectAction>(url('/git/project/pull'), json('POST'));
    },

    push(): Promise<ApiResult<GitProjectAction>> {
      return request<GitProjectAction>(url('/git/project/push'), json('POST'));
    },

    diff(filePath: string, staged = false): Promise<ApiResult<GitDiff>> {
      const qs = new URLSearchParams({ path: filePath, staged: String(staged) });
      return request<GitDiff>(url(`/git/project/diff?${qs.toString()}`));
    },

    resolveConflict(
      filePath: string,
      strategy: ResolveStrategy,
      content?: string,
    ): Promise<ApiResult<GitProjectAction>> {
      return request<GitProjectAction>(
        url('/git/project/conflicts/resolve'),
        json('POST', { path: filePath, strategy, content }),
      );
    },

    continueMerge(): Promise<ApiResult<GitProjectAction>> {
      return request<GitProjectAction>(url('/git/project/merge/continue'), json('POST'));
    },

    abortMerge(): Promise<ApiResult<GitProjectAction>> {
      return request<GitProjectAction>(url('/git/project/merge/abort'), json('POST'));
    },
  };
}

export const projectGitApi = createProjectGitApi(null);
