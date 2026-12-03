import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { message, Popover } from 'antd';
import { MarkdownView } from '@/features/notes/MarkdownView';
import { VditorEditor } from '@/features/notes/VditorEditor';
import { useAppStore } from '@/store';
import { mindmapApi } from '@/features/mindmap/api';
import type { NoteDetail } from '@/features/mindmap/api';
import { errorMessage } from '@/utils/http';

/** Typora 默认快捷键（macOS 用 Cmd，其余平台用 Ctrl） */
const SHORTCUTS: Array<[string, string]> = [
  ['Ctrl/⌘ + B', '加粗'],
  ['Ctrl/⌘ + I', '斜体'],
  ['Ctrl/⌘ + U', '下划线'],
  ['Ctrl/⌘ + K', '超链接'],
  ['Ctrl/⌘ + 1~6', '标题 1~6'],
  ['Ctrl/⌘ + 0', '正文段落'],
  ['Ctrl/⌘ + Shift + K', '代码块'],
  ['Ctrl/⌘ + Shift + `', '行内代码'],
  ['Ctrl/⌘ + Shift + Q', '引用'],
  ['Ctrl/⌘ + Shift + [', '有序列表'],
  ['Ctrl/⌘ + Shift + ]', '无序列表'],
  ['Ctrl/⌘ + T', '表格'],
  ['Ctrl/⌘ + S', '保存'],
];

/** 正文宽度：编辑/预览均默认自适应铺满（full），可拖右侧手柄或点顶栏「−/＋」调整，选择会被记忆 */
const NOTE_WIDTH_KEY = 'lm.note.width.v4';
const PREVIEW_WIDTH_KEY = 'lm.note.preview.width';
const NOTE_WIDTH_DEFAULT = 1600;
const NOTE_WIDTH_MIN = 560;
const NOTE_WIDTH_MAX = 2400;
/** 顶栏宽度微调步长 */
const NOTE_WIDTH_STEP = 80;

/** 正文宽度：'full' 表示铺满顶栏以下的可用区域 */
type NoteWidth = 'full' | number;

function readNoteWidth(): NoteWidth {
  const raw = window.localStorage.getItem(NOTE_WIDTH_KEY);
  if (!raw || raw === 'full') return 'full';
  const value = Number(raw);
  if (Number.isFinite(value) && value >= NOTE_WIDTH_MIN && value <= NOTE_WIDTH_MAX) return value;
  return 'full';
}

function readPreviewWidth(): NoteWidth {
  const raw = window.localStorage.getItem(PREVIEW_WIDTH_KEY);
  if (!raw || raw === 'full') return 'full';
  const value = Number(raw);
  if (Number.isFinite(value) && value >= NOTE_WIDTH_MIN && value <= NOTE_WIDTH_MAX) return value;
  return 'full';
}

function ShortcutHelp(): JSX.Element {
  return (
    <div className="lm-shortcuts">
      {SHORTCUTS.map(([key, desc]) => (
        <div className="row" key={key}>
          <code>{key}</code>
          <span>{desc}</span>
        </div>
      ))}
    </div>
  );
}


/**
 * 把 markdownize 拼出来的 Markdown 反向解析回 { content, tags, remark }。
 * 约定：
 *   一级标题 `# xxx` 跳过（不是 note 的字段）
 *   `**标签**：a, b, c` → note.t
 *   `**备注**：xxx` → note.r
 *   剩下所有正文 → note.c
 */
function parseNoteMarkdown(md: string): { content: string; tags: string[]; remark: string } {
  if (!md) return { content: '', tags: [], remark: '' };
  const lines = md.split('\n');
  const body: string[] = [];
  let tags: string[] = [];
  let remark = '';
  for (const raw of lines) {
    const line = raw;
    if (/^#\s+/.test(line)) continue;
    const tagMatch = line.match(/^\*\*标签\*\*[：:]\s*(.+)$/);
    if (tagMatch) {
      tags = tagMatch[1]
        .split(/[,，、]/)
        .map((t) => t.trim())
        .filter(Boolean);
      continue;
    }
    const remarkMatch = line.match(/^\*\*备注\*\*[：:]\s*(.+)$/);
    if (remarkMatch) {
      remark = remarkMatch[1].trim();
      continue;
    }
    body.push(line);
  }
  return { content: body.join('\n').trim(), tags, remark };
}

/** NoteDetail → 编辑器 Markdown（保留标签/备注行，便于继续编辑） */
function noteToMarkdown(note: NoteDetail): string {
  const lines = [`# ${note.label || '笔记'}`, '', note.content || ''];
  if (note.tags?.length) lines.push('', '**标签**：' + note.tags.join('、'));
  if (note.remark) lines.push('', '**备注**：' + note.remark);
  return lines.join('\n');
}

/**
 * 笔记详情页：
 * - 默认进入 Vditor ir 编辑模式（打开文档即可编辑）
 * - mode=view 进入预览态
 * - 数据来自 F-1，保存调用 F-2，均以后端数据库为准
 */
export function NotePage(): JSX.Element {
  const [params] = useSearchParams();

  const [title, setTitle] = useState(params.get('title') || '笔记');
  const node = params.get('node') || '';
  const md = params.get('md') || '';
  const mapId = params.get('mapId');
  const nodeId = params.get('nodeId');
  const propId = params.get('propId');
  // 打开文档默认进入编辑模式；仅显式传 mode=view 时查看预览
  const initialMode = (params.get('mode') as 'view' | 'edit') || 'edit';

  const [mode, setMode] = useState<'view' | 'edit'>(initialMode);
  const [draft, setDraft] = useState(md);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [contentWidth, setContentWidth] = useState<NoteWidth>(readNoteWidth);
  const [previewWidth, setPreviewWidth] = useState<NoteWidth>(readPreviewWidth);
  const vditorRef = useRef<import('vditor').default | null>(null);

  const setActiveMap = useAppStore((s) => s.setActiveMap);
  const saveNote = useAppStore((s) => s.saveNote);

  // 从后端读取最新笔记（F-1），用服务端内容覆盖 URL 里的初始值
  useEffect(() => {
    if (!mapId || !nodeId || !propId) return;
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const { data } = await mindmapApi.getNote(mapId, nodeId, propId);
        if (cancelled) return;
        setTitle(data.label || '笔记');
        setDraft(noteToMarkdown(data));
      } catch (err) {
        if (!cancelled) message.error(errorMessage(err, '读取笔记失败'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mapId, nodeId, propId]);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [mode]);

  const handleSave = useCallback(async () => {
    if (saving) return; // 保存进行中，忽略重复的 Ctrl/⌘+S 或按钮点击
    if (!mapId || !nodeId || !propId) {
      message.warning('缺少地图或文档上下文，无法保存到数据库');
      return;
    }
    setSaving(true);
    try {
      const raw = vditorRef.current?.getValue() ?? draft;
      const parsed = parseNoteMarkdown(raw);
      setActiveMap(mapId);
      await saveNote(mapId, nodeId, propId, {
        content: parsed.content,
        tags: parsed.tags,
        remark: parsed.remark,
      });
      // 保存后保持编辑模式，仅提示成功
      message.success('保存成功');
      setDraft(raw);
    } catch (err) {
      message.error(errorMessage(err, '保存失败'));
    } finally {
      setSaving(false);
    }
  }, [mapId, nodeId, propId, saveNote, setActiveMap, draft, saving]);

  const canSave = Boolean(mapId && nodeId && propId);
  const isEditMode = mode === 'edit' && canSave;

  // 分别记忆编辑/预览宽度：两者默认均为 full（自适应铺满）
  useEffect(() => {
    window.localStorage.setItem(NOTE_WIDTH_KEY, String(contentWidth));
  }, [contentWidth]);
  useEffect(() => {
    window.localStorage.setItem(PREVIEW_WIDTH_KEY, String(previewWidth));
  }, [previewWidth]);

  /** 拖动正文右侧手柄调整宽度：向右拖变宽；双击恢复自适应铺满 */
  const startResize = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      event.preventDefault();
      const startX = event.clientX;
      const edit = mode === 'edit' && canSave;
      const currentWidth = edit ? contentWidth : previewWidth;
      // 铺满状态时以当前实际渲染宽度作为拖拽起点
      const columnWidth = document
        .querySelector(edit ? '.lm-note-column' : '.lm-note-article')
        ?.getBoundingClientRect().width;
      const startWidth =
        currentWidth === 'full' ? Math.round(columnWidth ?? NOTE_WIDTH_DEFAULT) : currentWidth;
      const maxWidth = Math.max(NOTE_WIDTH_MAX, startWidth);
      const grip = event.currentTarget;
      grip.classList.add('active');

      const onMove = (ev: MouseEvent): void => {
        const next = Math.min(maxWidth, Math.max(NOTE_WIDTH_MIN, startWidth + (ev.clientX - startX)));
        if (edit) setContentWidth(next);
        else setPreviewWidth(next);
      };
      const onUp = (): void => {
        grip.classList.remove('active');
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };

      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [mode, canSave, contentWidth, previewWidth],
  );

  const widthGrip = (
    <div
      className="lm-note-grip"
      role="separator"
      aria-orientation="vertical"
      aria-label="拖动调整正文宽度"
      title="拖动调整正文宽度，双击恢复铺满"
      onMouseDown={startResize}
      onDoubleClick={() => (isEditMode ? setContentWidth('full') : setPreviewWidth('full'))}
    />
  );

  const activeWidth = isEditMode ? contentWidth : previewWidth;
  // 内联变量仅在有明确像素宽度时注入；full 由 .is-full 铺满（编辑/预览通用）
  const bodyWidthPx = activeWidth === 'full' ? null : activeWidth;

  /** 当前可用宽度（编辑态扣掉 Vditor 左右各 50px 内边距；预览态扣掉页面内边距、间距与大纲占位） */
  const measureAvailable = (): number => {
    const body = document.querySelector('.lm-note-body') as HTMLElement | null;
    if (!body) return NOTE_WIDTH_MAX;
    if (isEditMode) {
      // 编辑态容器宽度会随 --note-width 变化，需取不受 max-width 限制的父级宽度
      const hostWidth = body.parentElement?.clientWidth ?? NOTE_WIDTH_MAX;
      return Math.max(NOTE_WIDTH_MIN, Math.round(hostWidth - 100));
    }
    const article = document.querySelector('.lm-note-article') as HTMLElement | null;
    const outline = document.querySelector('.lm-note-outline') as HTMLElement | null;
    if (!article) return NOTE_WIDTH_MAX;
    const cs = getComputedStyle(body);
    const padding = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
    const gap = parseFloat(cs.columnGap || '0') || 0;
    const outlineW = outline ? outline.getBoundingClientRect().width : 0;
    const available = body.clientWidth - padding - outlineW - (outline ? gap : 0);
    return Math.max(NOTE_WIDTH_MIN, Math.round(available));
  };

  /** 顶栏 −/＋ 微调宽度；处于铺满时，按「−」先切到当前可见宽度再收窄，按「＋」保持铺满 */
  const stepWidth = (direction: 1 | -1): void => {
    const setWidth = isEditMode ? setContentWidth : setPreviewWidth;
    const available = measureAvailable();
    if (activeWidth === 'full') {
      if (direction < 0) setWidth(Math.max(NOTE_WIDTH_MIN, available - NOTE_WIDTH_STEP));
      return;
    }
    const next = activeWidth + direction * NOTE_WIDTH_STEP;
    // 放大到可见宽度即回到铺满，避免需要连点多次
    if (direction > 0 && next >= available) {
      setWidth('full');
      return;
    }
    setWidth(Math.min(NOTE_WIDTH_MAX, Math.max(NOTE_WIDTH_MIN, next)));
  };

  const widthText = activeWidth === 'full' ? '铺满' : String(activeWidth);

  return (
    <div className="lm-page">
      <div className="lm-note-header">
        <b>{title}</b>
        {node && <span className="node">所属节点：{node}</span>}
        <span className="sp" />
        {mapId && (
          <Link className="bar-link" to={`/map/${encodeURIComponent(mapId)}`}>
            ← 返回脑图
          </Link>
        )}
        <Link className="bar-link" to="/">
          返回首页
        </Link>
        <div className="lm-width-ctl" title="调整正文宽度（也可拖动正文右侧手柄）">
          <button className="mini" aria-label="减小正文宽度" onClick={() => stepWidth(-1)}>
            −
          </button>
          <span className="val">{widthText}</span>
          <button className="mini" aria-label="增大正文宽度" onClick={() => stepWidth(1)}>
            ＋
          </button>
        </div>
        {canSave && mode === 'edit' && (
          <>
            <Popover
              placement="bottomRight"
              trigger="click"
              title="快捷键（默认与 Typora 一致）"
              content={<ShortcutHelp />}
            >
              <button className="mini">快捷键</button>
            </Popover>
            <button className="mini primary" onClick={handleSave} disabled={saving || loading}>
              {saving ? '保存中…' : '保存到笔记'}
            </button>
          </>
        )}
        {canSave && (
          <button
            className="mini"
            onClick={() => setMode(mode === 'edit' ? 'view' : 'edit')}
            disabled={saving}
          >
            {mode === 'edit' ? '切换预览' : '切换编辑'}
          </button>
        )}
      </div>

      <div
        className={`lm-note-body${isEditMode ? ' is-edit' : ''}${activeWidth === 'full' ? ' is-full' : ''}`}
        style={bodyWidthPx ? ({ '--note-width': `${bodyWidthPx}px` } as React.CSSProperties) : undefined}
      >
        {isEditMode ? (
          <div className="lm-note-column">
            <VditorEditor
              initialValue={draft}
              mode="ir"
              height="calc(100vh - 140px)"
              disabled={saving}
              onChange={setDraft}
              onSave={() => void handleSave()}
              onReady={(editor) => {
                vditorRef.current = editor;
              }}
            />
            {widthGrip}
          </div>
        ) : (
          <MarkdownView markdown={draft} grip={widthGrip} />
        )}
      </div>
    </div>
  );
}

export default NotePage;
