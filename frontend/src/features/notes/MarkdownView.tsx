import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import Vditor from 'vditor';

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
  const diagramHostRef = useRef<HTMLDivElement>(null);
  const renderVersionRef = useRef(0);
  // StrictMode 会触发空内容预览与数据加载后的正文预览；串行执行避免旧渲染覆盖新内容
  const renderQueueRef = useRef<Promise<void>>(Promise.resolve());
  const [headings, setHeadings] = useState<MarkdownHeading[]>([]);
  const [activeId, setActiveId] = useState('');
  const [diagram, setDiagram] = useState<SVGSVGElement | null>(null);
  const [diagramZoom, setDiagramZoom] = useState(1);
  const diagramZoomRef = useRef(1);
  diagramZoomRef.current = diagramZoom;
  // 滚轮缩放后需要把滚动位置同步到鼠标所指的新坐标
  const pendingDiagramScrollRef = useRef<{ left: number; top: number } | null>(null);

  useEffect(() => {
    const content = contentRef.current;
    if (!content) return;

    let cancelled = false;
    const version = ++renderVersionRef.current;

    const render = async (): Promise<void> => {
      // 排队期间如果已有更新内容，直接跳过这次过期渲染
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

  // 克隆已渲染的 SVG，避免重新执行 Mermaid，也不向弹窗注入未信任的 HTML 字符串
  useEffect(() => {
    const host = diagramHostRef.current;
    if (!diagram || !host) return;
    const clone = diagram.cloneNode(true) as SVGSVGElement;
    clone.removeAttribute('width');
    clone.removeAttribute('height');
    clone.style.maxWidth = 'none';
    clone.setAttribute('aria-label', 'Mermaid 大图预览');
    host.replaceChildren(clone);
    return () => host.replaceChildren();
  }, [diagram]);

  useLayoutEffect(() => {
    const canvas = diagramHostRef.current;
    const pending = pendingDiagramScrollRef.current;
    if (!canvas || !pending) return;
    canvas.scrollLeft = pending.left;
    canvas.scrollTop = pending.top;
    pendingDiagramScrollRef.current = null;
  }, [diagramZoom]);

  // 大图画布：左键抓取平移 + 以鼠标位置为中心的滚轮缩放，交互与脑图画布一致
  useEffect(() => {
    const canvas = diagramHostRef.current;
    if (!diagram || !canvas) return;

    let drag: { x: number; y: number; left: number; top: number } | null = null;

    const onMouseDown = (event: MouseEvent): void => {
      if (event.button !== 0) return;
      drag = {
        x: event.clientX,
        y: event.clientY,
        left: canvas.scrollLeft,
        top: canvas.scrollTop,
      };
      canvas.classList.add('dragging');
      // 禁止 SVG 文本选中和原生图片拖拽，避免与抓取平移冲突
      event.preventDefault();
    };
    const onMouseMove = (event: MouseEvent): void => {
      if (!drag) return;
      canvas.scrollLeft = drag.left - (event.clientX - drag.x);
      canvas.scrollTop = drag.top - (event.clientY - drag.y);
    };
    const onMouseUp = (): void => {
      drag = null;
      canvas.classList.remove('dragging');
    };
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      const previousZoom = diagramZoomRef.current;
      const factor = event.deltaY < 0 ? 1.12 : 0.89;
      const nextZoom = Math.max(0.5, Math.min(3, previousZoom * factor));
      if (Math.abs(nextZoom - previousZoom) < 0.001) return;

      const rect = canvas.getBoundingClientRect();
      const mouseX = event.clientX - rect.left;
      const mouseY = event.clientY - rect.top;
      const contentX = canvas.scrollLeft + mouseX;
      const contentY = canvas.scrollTop + mouseY;
      pendingDiagramScrollRef.current = {
        left: contentX * (nextZoom / previousZoom) - mouseX,
        top: contentY * (nextZoom / previousZoom) - mouseY,
      };
      // 连续滚轮事件可能先于 React 渲染到达，需要立即更新 ref 作为下次缩放基准
      diagramZoomRef.current = nextZoom;
      setDiagramZoom(nextZoom);
    };

    canvas.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      canvas.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.classList.remove('dragging');
    };
  }, [diagram]);

  useEffect(() => {
    if (!diagram) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setDiagram(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [diagram]);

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
    if (svg) {
      setDiagramZoom(1);
      setDiagram(svg);
    }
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

      {diagram && (
        <div className="lm-diagram-modal" role="dialog" aria-modal="true" aria-label="Mermaid 大图预览">
          <div className="lm-diagram-dialog">
            <div className="lm-diagram-toolbar">
              <b>Mermaid 图预览</b>
              <span className="lm-diagram-hint">拖动平移 · 滚轮缩放</span>
              <span style={{ flex: 1 }} />
              <button className="mini" type="button" onClick={() => setDiagramZoom((zoom) => Math.max(0.5, zoom - 0.25))} disabled={diagramZoom <= 0.5}>
                −
              </button>
              <button className="mini lm-diagram-zoom" type="button" onClick={() => setDiagramZoom(1)} title="恢复 100%">
                {Math.round(diagramZoom * 100)}%
              </button>
              <button className="mini" type="button" onClick={() => setDiagramZoom((zoom) => Math.min(3, zoom + 0.25))} disabled={diagramZoom >= 3}>
                +
              </button>
              <button className="mini" type="button" onClick={() => setDiagram(null)} autoFocus>
                关闭
              </button>
            </div>
            <div
              ref={diagramHostRef}
              className="lm-diagram-canvas"
              title="按住鼠标左键拖动平移，滚动滚轮缩放"
              style={{ '--diagram-zoom': diagramZoom } as CSSProperties}
            />
          </div>
        </div>
      )}
    </>
  );
}
