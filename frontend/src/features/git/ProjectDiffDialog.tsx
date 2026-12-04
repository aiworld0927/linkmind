import { useEffect } from 'react';
import type { GitDiff, GitDiffLine } from './types';

interface ProjectDiffDialogProps {
  open: boolean;
  diff: GitDiff | null;
  loading: boolean;
  onClose: () => void;
}

/** 单文件行级差异查看器：双行号 + 新增/删除/上下文/冲突行。 */
export function ProjectDiffDialog({
  open,
  diff,
  loading,
  onClose,
}: ProjectDiffDialogProps): JSX.Element | null {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const signOf = (line: GitDiffLine): string => {
    if (line.type === 'add') return '+';
    if (line.type === 'del') return '-';
    if (line.type === 'conflict') return '!';
    return ' ';
  };

  return (
    <div
      className="gp-diff-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="gp-diff-modal">
        <div className="gp-diff-hd">
          <span className="gp-diff-path">{diff?.path ?? '加载中…'}</span>
          {diff && (
            <span className="gp-diff-stats">
              <span className="add">+{diff.additions}</span>
              <span className="del">-{diff.deletions}</span>
              <span className="same">{diff.staged ? '已暂存' : '工作区'}</span>
            </span>
          )}
          <span style={{ flex: 1 }} />
          <button className="mini" onClick={onClose}>
            关闭
          </button>
        </div>
        <div className="gp-diff-body">
          {loading && <div className="empty">正在读取差异…</div>}
          {!loading && !diff && <div className="empty">未获取到差异内容</div>}
          {!loading && diff && (
            <table className="gp-diff-table">
              <tbody>
                {diff.hunks.map((hunk, hi) => {
                  const oldCount = hunk.lines.filter((l) => l.type !== 'add').length;
                  const newCount = hunk.lines.filter((l) => l.type !== 'del').length;
                  return (
                    <FragmentHunk
                      key={`${hunk.old_start}-${hunk.new_start}-${hi}`}
                      header={`@@ -${hunk.old_start},${oldCount} +${hunk.new_start},${newCount} @@`}
                      lines={hunk.lines}
                      signOf={signOf}
                    />
                  );
                })}
                {!diff.hunks.length && (
                  <tr>
                    <td colSpan={4} className="gp-diff-empty">
                      没有可显示的差异（可能已提交或文件无变化）
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
        <div className="gp-diff-ft">
          绿色为新增，红色为删除；修改内容以红色旧行 + 绿色新行成对展示。
        </div>
      </div>
    </div>
  );
}

function FragmentHunk({
  header,
  lines,
  signOf,
}: {
  header: string;
  lines: GitDiffLine[];
  signOf: (line: GitDiffLine) => string;
}): JSX.Element {
  return (
    <>
      <tr className="hunk">
        <td colSpan={4}>{header}</td>
      </tr>
      {lines.map((line, index) => (
        <tr key={index} className={line.type}>
          <td className="ln">{line.old_no ?? ''}</td>
          <td className="ln">{line.new_no ?? ''}</td>
          <td className="sign">{signOf(line)}</td>
          <td className="code">{line.content || ' '}</td>
        </tr>
      ))}
    </>
  );
}

export default ProjectDiffDialog;
