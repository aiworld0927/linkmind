import { useEffect, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import Vditor from 'vditor';
import { DiagramZoomDialog } from './DiagramZoom';
import { ensureMermaidTuned } from './mermaidSetup';
import { enableTableColumnResize } from './tableResize';

interface MarkdownHeading {
  id: string;
  level: number;
  text: string;
}

interface MarkdownViewProps {
  markdown: string;
  /** 正文右侧的宽度拖拽手柄（由 NotePage 注入，预览/编辑共用同一宽度） */
  grip?: ReactNode;
}

/** 优先使用 Clipboard API；HTTP 或权限受限时回退到传统复制能力 */
async function copyText(text: string): Promise<void> {
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // 继续尝试兼容方案
    }
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  textarea.style.pointerEvents = 'none';
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  const succeeded = document.execCommand('copy');
  textarea.remove();
  if (!succeeded) throw new Error('浏览器未允许复制');
}

/** 更新复制按钮的即时反馈；Vditor 重渲染后按钮会被自动移除 */
async function copyCode(button: HTMLButtonElement, text: string): Promise<void> {
  button.disabled = true;
  try {
    await copyText(text);
    button.textContent = '已复制';
    button.dataset.state = 'success';
  } catch {
    button.textContent = '复制失败';
    button.dataset.state = 'error';
  } finally {
    button.disabled = false;
    window.setTimeout(() => {
      if (!button.isConnected) return;
      button.textContent = '复制';
      delete button.dataset.state;
    }, 1600);
  }
}

/**
 * 笔记预览：与编辑器共用 Vditor/Lute 渲染管线。
 * - 支持 GFM 表格、代码高亮、Mermaid 等完整 Markdown 语法；
 * - 所有脚本和主题均从本地 /vditor 加载，不依赖外网 CDN；
 * - 代码块带一键复制按钮，Mermaid 图可点击打开大图并缩放；
 * - 渲染完成后提取标题，供右侧大纲定位。
 */
export function MarkdownView({ markdown, grip }: MarkdownViewProps) {
  const contentRef = useRef<HTMLDivElement>(null);
  const renderVersionRef = useRef(0);
  /** 表格列宽拖拽清理函数（每次重渲染前释放旧监听） */
  const tableResizeCleanupRef = useRef<(() => void) | null>(null);
  // StrictMode 会触发空内容预览与数据加载后的正文预览；串行执行避免旧渲染覆盖新内容
  const renderQueueRef = useRef<Promise<void>>(Promise.resolve());
  const [headings, setHeadings] = useState<MarkdownHeading[]>([]);
  const [activeId, setActiveId] = useState('');
  const [diagram, setDiagram] = useState<SVGSVGElement | null>(null);

  useEffect(() => {
    const content = contentRef.current;
    if (!content) return;

    let cancelled = false;
    const version = ++renderVersionRef.current;

    const render = async (): Promise<void> => {
      // 排队期间如果已有更新内容，直接跳过这次过期渲染
      if (cancelled || version !== renderVersionRef.current) return;
      // 先加载并调优 Mermaid，保证首次渲染即使用统一的走线/间距配置
      await ensureMermaidTuned();
      if (cancelled || version !== renderVersionRef.current) return;
      try {
        await Vditor.preview(content, markdown, {
          mode: 'light',
          lang: 'zh_CN',
          cdn: '/vditor',
          anchor: 0,
          after: () => {
            if (cancelled || version !== renderVersionRef.current) return;
            const nextHeadings = Array.from(
              content.querySelectorAll<HTMLHeadingElement>('h1, h2, h3, h4, h5, h6'),
            ).map((element, index) => {
              const id = `h-${index + 1}`;
              element.id = id;
              element.style.scrollMarginTop = '78px';
              return {
                id,
                level: Number(element.tagName.slice(1)),
                text: element.textContent?.trim() || `标题 ${index + 1}`,
              };
            });
            setHeadings(nextHeadings);
            setActiveId(nextHeadings[0]?.id ?? '');

            // 按钮通过事件委托响应点击，避免为每个代码块单独绑定监听器
            content.querySelectorAll<HTMLPreElement>('pre').forEach((pre, index) => {
              if (!pre.querySelector('code') || pre.querySelector('.lm-code-copy')) return;
              const button = document.createElement('button');
              button.type = 'button';
              button.className = 'lm-code-copy';
              button.textContent = '复制';
              button.setAttribute('aria-label', `复制第 ${index + 1} 段代码`);
              pre.appendChild(button);
            });

            // 表格列宽可拖动调整
            tableResizeCleanupRef.current?.();
            tableResizeCleanupRef.current = enableTableColumnResize(content);
          },
        });
      } catch (error: unknown) {
        if (cancelled || version !== renderVersionRef.current) return;
        console.error('[linkmind] Markdown 预览渲染失败:', error);
        content.textContent = '文档渲染失败，请切换到编辑模式检查 Markdown 内容。';
        setHeadings([]);
        setActiveId('');
      }
    };

    renderQueueRef.current = renderQueueRef.current.then(render, render);

    return () => {
      cancelled = true;
      // 卸载或重渲染时释放表格列宽拖拽监听
      tableResizeCleanupRef.current?.();
      tableResizeCleanupRef.current = null;
    };
  }, [markdown]);

  useEffect(() => {
    if (headings.length === 0) return;

    const updateActive = (): void => {
      let current = headings[0].id;
      headings.forEach((heading) => {
        const element = document.getElementById(heading.id);
        if (element && element.getBoundingClientRect().top <= 90) current = heading.id;
      });
      setActiveId(current);
    };

    updateActive();
    // 捕获阶段可接收笔记滚动容器 .lm-page 的 scroll 事件
    window.addEventListener('scroll', updateActive, { passive: true, capture: true });
    return () => window.removeEventListener('scroll', updateActive, true);
  }, [headings]);

  // 克隆与缩放/拖动交互统一由 DiagramZoomDialog 处理（编辑模式共用同一组件）

  const jumpTo = (id: string): void => {
    setActiveId(id);
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleContentClick = (event: ReactMouseEvent<HTMLDivElement>): void => {
    const target = event.target;
    if (!(target instanceof Element)) return;

    const copyButton = target.closest<HTMLButtonElement>('.lm-code-copy');
    if (copyButton) {
      event.preventDefault();
      event.stopPropagation();
      const code = copyButton.closest('pre')?.querySelector('code')?.textContent ?? '';
      void copyCode(copyButton, code);
      return;
    }

    const mermaid = target.closest('.language-mermaid');
    const svg = mermaid?.querySelector<SVGSVGElement>('svg');
    if (svg) setDiagram(svg);
  };

  return (
    <>
      <aside className="lm-note-outline">
        <h2>文档大纲</h2>
        {headings.length === 0 ? (
          <div style={{ padding: '6px 8px', fontSize: 12.5, color: '#8a94a6' }}>本文档暂无标题</div>
        ) : (
          headings.map((heading) => (
            <button
              key={heading.id}
              type="button"
              className={`lv${Math.min(heading.level, 3)}${activeId === heading.id ? ' active' : ''}`}
              onClick={() => jumpTo(heading.id)}
            >
              {heading.text}
            </button>
          ))
        )}
      </aside>
      <div className="lm-note-article">
        <div ref={contentRef} className="lm-note-markdown" onClick={handleContentClick} />
        {grip}
      </div>

      {diagram && <DiagramZoomDialog svg={diagram} onClose={() => setDiagram(null)} />}
    </>
  );
}
