import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';

interface DiagramZoomDialogProps {
  /** 已渲染的 Mermaid SVG；由调用方克隆展示，不重新执行 Mermaid */
  svg: SVGSVGElement;
  onClose: () => void;
}

/**
 * Mermaid 大图预览弹窗（预览/编辑模式共用）。
 * - 左键抓取拖动平移；
 * - 滚轮以鼠标位置为中心缩放（50%～300%），缩放后同步修正滚动位置；
 * - Esc 或「关闭」按钮退出；
 * - 通过克隆 SVG 展示，不向弹窗注入 HTML 字符串。
 */
export function DiagramZoomDialog({ svg, onClose }: DiagramZoomDialogProps): JSX.Element {
  const canvasRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(1);
  zoomRef.current = zoom;
  // 滚轮缩放后需要把滚动位置同步到鼠标所指的新坐标
  const pendingScrollRef = useRef<{ left: number; top: number } | null>(null);

  // 克隆已渲染的 SVG，避免重新执行 Mermaid
  useEffect(() => {
    const host = canvasRef.current;
    if (!host) return;
    const clone = svg.cloneNode(true) as SVGSVGElement;
    clone.removeAttribute('width');
    clone.removeAttribute('height');
    clone.style.maxWidth = 'none';
    clone.setAttribute('aria-label', 'Mermaid 大图预览');
    host.replaceChildren(clone);
    return () => host.replaceChildren();
  }, [svg]);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const pending = pendingScrollRef.current;
    if (!canvas || !pending) return;
    canvas.scrollLeft = pending.left;
    canvas.scrollTop = pending.top;
    pendingScrollRef.current = null;
  }, [zoom]);

  // 大图画布：左键抓取平移 + 以鼠标位置为中心的滚轮缩放，交互与脑图画布一致
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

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
      const previousZoom = zoomRef.current;
      const factor = event.deltaY < 0 ? 1.12 : 0.89;
      const nextZoom = Math.max(0.5, Math.min(3, previousZoom * factor));
      if (Math.abs(nextZoom - previousZoom) < 0.001) return;

      const rect = canvas.getBoundingClientRect();
      const mouseX = event.clientX - rect.left;
      const mouseY = event.clientY - rect.top;
      const contentX = canvas.scrollLeft + mouseX;
      const contentY = canvas.scrollTop + mouseY;
      pendingScrollRef.current = {
        left: contentX * (nextZoom / previousZoom) - mouseX,
        top: contentY * (nextZoom / previousZoom) - mouseY,
      };
      // 连续滚轮事件可能先于 React 渲染到达，需要立即更新 ref 作为下次缩放基准
      zoomRef.current = nextZoom;
      setZoom(nextZoom);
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
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div className="lm-diagram-modal" role="dialog" aria-modal="true" aria-label="Mermaid 大图预览">
      <div className="lm-diagram-dialog">
        <div className="lm-diagram-toolbar">
          <b>Mermaid 图预览</b>
          <span className="lm-diagram-hint">拖动平移 · 滚轮缩放</span>
          <span style={{ flex: 1 }} />
          <button
            className="mini"
            type="button"
            onClick={() => setZoom((value) => Math.max(0.5, value - 0.25))}
            disabled={zoom <= 0.5}
          >
            −
          </button>
          <button
            className="mini lm-diagram-zoom"
            type="button"
            onClick={() => setZoom(1)}
            title="恢复 100%"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            className="mini"
            type="button"
            onClick={() => setZoom((value) => Math.min(3, value + 0.25))}
            disabled={zoom >= 3}
          >
            +
          </button>
          <button className="mini" type="button" onClick={onClose} autoFocus>
            关闭
          </button>
        </div>
        <div
          ref={canvasRef}
          className="lm-diagram-canvas"
          title="按住鼠标左键拖动平移，滚动滚轮缩放"
          style={{ '--diagram-zoom': zoom } as CSSProperties}
        />
      </div>
    </div>
  );
}
