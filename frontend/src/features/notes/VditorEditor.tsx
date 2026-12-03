import { useEffect, useRef, useState } from 'react';
import Vditor from 'vditor';
import 'vditor/dist/index.css';
import { DiagramZoomDialog } from './DiagramZoom';
import { ensureMermaidTuned } from './mermaidSetup';
import { enableTableColumnResize } from './tableResize';

interface VditorEditorProps {
  /** 初始 Markdown 内容（仅首次挂载生效，后续用 setValue 同步） */
  initialValue: string;
  /** Typora-like mode：ir 即时渲染，sv 分屏，wysiwyg 所见即所得 */
  mode?: 'ir' | 'sv' | 'wysiwyg';
  /** 编辑器高度 */
  height?: number | string;
  /** 内容变化时回调 */
  onChange?: (value: string) => void;
  /** 暴露编辑器实例，父组件可 getValue/setValue */
  onReady?: (editor: Vditor) => void;
  /** Ctrl/Cmd+S 保存回调（与 Typora 一致） */
  onSave?: () => void;
  /** 保存期间禁用编辑（只读），保存结束后恢复 */
  disabled?: boolean;
}

/**
 * 触发 Vditor 工具栏按钮（等价于用户点击），复用其排版/撤销等内部逻辑。
 * 取不到元素时静默跳过，避免个别版本工具栏结构差异导致报错。
 */
function clickToolbar(editor: Vditor, name: string): void {
  const item = editor.vditor?.toolbar?.elements?.[name] as HTMLElement | undefined;
  item?.children[0]?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

/**
 * 设置标题级别（0 = 正文段落）。
 * Vditor 标题菜单结构：element.children[0] 是按钮，children[1] 是 h1~h6 面板，
 * 直接派发面板按钮的 click 事件即可复用其 processHeading 逻辑。
 */
function setHeadingLevel(editor: Vditor, level: number): void {
  const headings = editor.vditor?.toolbar?.elements?.headings as HTMLElement | undefined;
  if (!headings) return;
  const action = headings.children[0] as HTMLElement | undefined;
  if (!action) return;
  if (level === 0) {
    // 当前块是标题时，再点一次标题按钮即取消标题（正文）
    if (action.classList.contains('vditor-menu--current')) {
      action.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    }
    return;
  }
  const panel = headings.children[1] as HTMLElement | undefined;
  const button = panel?.children[level - 1] as HTMLElement | undefined;
  button?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

/** 下划线：Typora 使用 Ctrl/Cmd+U，Vditor 无内置命令，用 <u> 标签包裹选中内容 */
function underlineSelection(editor: Vditor): void {
  const selected = editor.getSelection();
  if (!selected) return;
  editor.deleteValue();
  editor.insertValue(`<u>${selected}</u>`);
}

/** 全部展开大纲：显示所有子级列表，重置折叠箭头 */
function expandOutline(host: HTMLElement): void {
  host.querySelectorAll<HTMLElement>('.vditor-outline__content ul').forEach((ul) => {
    if (ul.parentElement?.tagName === 'LI') ul.style.display = 'block';
  });
  host.querySelectorAll('.vditor-outline__action').forEach((icon) => {
    icon.classList.remove('vditor-outline__action--close');
  });
}

/** 收起到一级：只保留顶层大纲条目，隐藏所有子级列表 */
function collapseOutlineToLevelOne(host: HTMLElement): void {
  host.querySelectorAll<HTMLElement>('.vditor-outline__content ul').forEach((ul) => {
    if (ul.parentElement?.tagName === 'LI') ul.style.display = 'none';
  });
  host.querySelectorAll('.vditor-outline__action').forEach((icon) => {
    icon.classList.add('vditor-outline__action--close');
  });
}

/**
 * 增强 Vditor 内置大纲：
 * 1) 面板顶部注入「全部展开 / 收起到一级」按钮，默认收起到一级；
 * 2) 编辑区滚动时高亮当前章节对应的大纲条目（隐藏层级时向上找最近可见祖先）；
 * 3) 大纲被 Vditor 重新渲染后自动恢复当前展开状态。
 * 返回清理函数，供组件卸载时移除监听。
 */
function enhanceOutline(editor: Vditor): () => void {
  const host = editor.vditor?.outline?.element as HTMLElement | undefined;
  const root = editor.vditor?.ir?.element as HTMLElement | undefined;
  const content = host?.querySelector<HTMLElement>('.vditor-outline__content');
  if (!host || !root || !content) return () => {};

  host.classList.add('lm-outline');
  let mode: 'collapsed' | 'expanded' = 'collapsed';

  // 面板操作按钮（插在标题行下方；重新初始化时旧节点会随 host 一起销毁）
  const tools = document.createElement('div');
  tools.className = 'lm-outline-tools';
  tools.innerHTML =
    '<button type="button" data-act="expand">全部展开</button>' +
    '<button type="button" data-act="collapse">收起到一级</button>';
  host.querySelector('.vditor-outline__title')?.insertAdjacentElement('afterend', tools);

  const onToolsClick = (event: Event): void => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-act]');
    if (!button) return;
    mode = button.dataset.act === 'expand' ? 'expanded' : 'collapsed';
    applyMode();
    syncActive();
  };

  const applyMode = (): void => {
    if (mode === 'expanded') expandOutline(host);
    else collapseOutlineToLevelOne(host);
  };

  /** 根据编辑区滚动位置高亮对应大纲条目 */
  const syncActive = (): void => {
    const spans = Array.from(
      host.querySelectorAll<HTMLElement>('.vditor-outline__content span[data-target-id]'),
    );
    if (spans.length === 0) return;
    const headings = Array.from(root.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6'));
    if (headings.length === 0) return;

    // 以编辑区顶部 + 40px 作为「当前章节」判定线
    const threshold = root.getBoundingClientRect().top + 40;
    let activeId = headings[0].id;
    headings.forEach((heading) => {
      if (heading.getBoundingClientRect().top <= threshold) activeId = heading.id;
    });

    let activeSpan = spans.find((span) => span.dataset.targetId === activeId) ?? null;
    // 当前章节被折叠隐藏时，向上找到最近可见的祖先条目高亮
    while (activeSpan && activeSpan.getClientRects().length === 0) {
      const parentLi = activeSpan.closest('li')?.parentElement?.closest('li');
      activeSpan = parentLi?.querySelector(':scope > span') ?? null;
    }

    spans.forEach((span) => span.classList.toggle('lm-outline-active', span === activeSpan));
    if (activeSpan) {
      // 保证高亮条目处于大纲面板可视区域
      const offset = activeSpan.getBoundingClientRect().top - host.getBoundingClientRect().top;
      if (offset < 40) host.scrollTop += offset - 40;
      else if (offset > host.clientHeight - 32) host.scrollTop += offset - host.clientHeight + 32;
    }
  };

  // 滚动节流：每帧最多更新一次
  let raf = 0;
  const onScroll = (): void => {
    if (raf) return;
    raf = window.requestAnimationFrame(() => {
      raf = 0;
      syncActive();
    });
  };

  // Vditor 在撤销/重做等场景会重写 outline 内容，需要恢复展开状态与高亮
  const observer = new MutationObserver(() => {
    applyMode();
    syncActive();
  });
  observer.observe(content, { childList: true });

  tools.addEventListener('click', onToolsClick);
  root.addEventListener('scroll', onScroll, { passive: true });
  applyMode();
  syncActive();

  return () => {
    tools.removeEventListener('click', onToolsClick);
    observer.disconnect();
    root.removeEventListener('scroll', onScroll);
    if (raf) window.cancelAnimationFrame(raf);
    tools.remove();
    host.classList.remove('lm-outline');
  };
}

/**
 * Vditor 编辑器组件 — Typora 体验（ir 即时渲染模式）。
 * 关键约定：
 * - 只初始化一次（effect 依赖为空），避免 React StrictMode / 重渲染反复创建
 * - 资源走本地 /vditor（构建/开发时由 node_modules/vditor/dist 提供），不依赖外网 CDN
 * - 卸载时 destroy 并清空容器，防止 StrictMode 二次挂载时残留 DOM 报错
 * - 外部内容变化用 setValue 同步，不重建实例
 * - 快捷键默认对齐 Typora（Windows/Linux 用 Ctrl，macOS 用 Cmd），见 keydown 配置
 */
export function VditorEditor({
  initialValue,
  mode = 'ir',
  height = 720,
  onChange,
  onReady,
  onSave,
  disabled = false,
}: VditorEditorProps): JSX.Element {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useRef<Vditor | null>(null);
  /** 编辑器增强（大纲按钮/高亮/Mermaid 点击放大）的清理函数 */
  const editorCleanupRef = useRef<(() => void) | null>(null);
  /** 当前查看大图的 Mermaid SVG（null 表示未打开） */
  const [diagramSvg, setDiagramSvg] = useState<SVGSVGElement | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let disposed = false;
    let instance: Vditor | null = null;

    // 先加载并调优 Mermaid（走线/间距），保证编辑区首次渲染即使用统一配置
    void (async () => {
      await ensureMermaidTuned();
      if (disposed || !hostRef.current) return;
      try {
      instance = new Vditor(host, {
        cdn: '/vditor',
        lang: 'zh_CN',
        mode,
        height,
        placeholder: '开始书写，支持 Markdown…',
        value: initialValue,
        toolbar: [
          'emoji',
          // 以下项清空 Vditor 默认快捷键，避免与下面自定义的 Typora 按键冲突
          { name: 'headings', hotkey: '' },
          'bold',
          'italic',
          { name: 'strike', hotkey: '' },
          '|',
          { name: 'line', hotkey: '' },
          { name: 'quote', hotkey: '' },
          { name: 'list', hotkey: '' },
          { name: 'ordered-list', hotkey: '' },
          { name: 'check', hotkey: '' },
          { name: 'outdent', hotkey: '' },
          { name: 'indent', hotkey: '' },
          '|',
          { name: 'code', hotkey: '' },
          { name: 'inline-code', hotkey: '' },
          { name: 'table', hotkey: '' },
          '|',
          'link',
          'undo',
          'redo',
          '|',
          'outline',
          'fullscreen',
          'edit-mode',
        ],
        toolbarConfig: { pin: true },
        cache: { enable: false },
        // 大纲面板：进入文档时默认展开（左侧），工具栏「大纲」按钮保持打开态
        outline: { enable: true, position: 'left' },
        undoDelay: 500,
        // 快捷键对齐 Typora 默认值：
        //   Ctrl/Cmd+B/I/K  加粗 / 斜体 / 超链接（Vditor 内置，保持一致）
        //   Ctrl/Cmd+1~6    标题 1~6；Ctrl/Cmd+0 正文
        //   Ctrl/Cmd+Shift+K        代码块
        //   Ctrl/Cmd+Shift+`        行内代码
        //   Ctrl/Cmd+Shift+Q        引用
        //   Ctrl/Cmd+Shift+[ / ]    有序 / 无序列表
        //   Ctrl/Cmd+T      表格
        //   Ctrl/Cmd+U      下划线
        //   Ctrl/Cmd+S      保存
        keydown: (event: KeyboardEvent) => {
          const editor = instanceRef.current ?? instance;
          if (!editor) return;
          const mod = event.ctrlKey || event.metaKey;
          if (!mod || event.altKey || event.isComposing) return;

          const key = event.key.toLowerCase();
          const code = event.code;

          // Ctrl/Cmd+S 保存
          if (!event.shiftKey && key === 's') {
            event.preventDefault();
            onSaveRef.current?.();
            return;
          }

          // Ctrl/Cmd+Shift+S 暂无「另存为」，拦截浏览器默认保存对话框
          if (event.shiftKey && key === 's') {
            event.preventDefault();
            return;
          }

          // Ctrl/Cmd+1~6 标题，Ctrl/Cmd+0 正文
          if (!event.shiftKey && /^(Digit|Numpad)[0-6]$/.test(code)) {
            event.preventDefault();
            setHeadingLevel(editor, Number(code.slice(-1)));
            return;
          }

          // Ctrl/Cmd+U 下划线（Typora 默认）
          if (!event.shiftKey && key === 'u') {
            event.preventDefault();
            underlineSelection(editor);
            return;
          }

          // Ctrl/Cmd+T 表格
          if (!event.shiftKey && key === 't') {
            event.preventDefault();
            clickToolbar(editor, 'table');
            return;
          }

          if (!event.shiftKey) return;

          // Ctrl/Cmd+Shift+Z 重做（macOS 习惯）
          if (key === 'z') {
            event.preventDefault();
            clickToolbar(editor, 'redo');
            return;
          }

          // Ctrl/Cmd+Shift+K 代码块
          if (key === 'k') {
            event.preventDefault();
            clickToolbar(editor, 'code');
            return;
          }
          // Ctrl/Cmd+Shift+` 行内代码
          if (code === 'Backquote') {
            event.preventDefault();
            clickToolbar(editor, 'inline-code');
            return;
          }
          // Ctrl/Cmd+Shift+Q 引用
          if (key === 'q') {
            event.preventDefault();
            clickToolbar(editor, 'quote');
            return;
          }
          // Ctrl/Cmd+Shift+[ 有序列表；Ctrl/Cmd+Shift+] 无序列表
          if (code === 'BracketLeft') {
            event.preventDefault();
            clickToolbar(editor, 'ordered-list');
            return;
          }
          if (code === 'BracketRight') {
            event.preventDefault();
            clickToolbar(editor, 'list');
          }
        },
        input: (value: string) => {
          if (!disposed) onChangeRef.current?.(value);
        },
        after: () => {
          if (disposed) return;
          instanceRef.current = instance;
          // Vditor 默认只渲染「大纲」按钮，不会主动展开面板；
          // 这里在初始化完成后展开一次，并同步按钮高亮（再次点击可收起）。
          if (instance) {
            const outlineEl = instance.vditor.outline?.element;
            if (outlineEl && getComputedStyle(outlineEl).display === 'none') {
              instance.vditor.outline.toggle(instance.vditor, true, false);
            }
            // 大纲增强 + 编辑态 Mermaid 点击放大（与预览共用 DiagramZoomDialog）
            editorCleanupRef.current?.();
            const cleanupOutline = enhanceOutline(instance);
            const irRoot = instance.vditor?.ir?.element as HTMLElement | undefined;
            const onDiagramClick = (event: MouseEvent): void => {
              const target = event.target;
              if (!(target instanceof Element)) return;
              // 复制按钮等交互保持原生行为
              if (target.closest('.vditor-copy, button')) return;
              const svg = target.closest('.language-mermaid')?.querySelector('svg');
              if (!svg) return;
              // 阻止 Vditor 将代码块切回源码编辑，直接打开大图
              event.preventDefault();
              event.stopPropagation();
              setDiagramSvg(svg as SVGSVGElement);
            };
            irRoot?.addEventListener('click', onDiagramClick, true);
            // 表格列宽可拖动调整（与预览一致，不向表格注入节点）
            const cleanupTables = irRoot ? enableTableColumnResize(irRoot) : () => {};
            editorCleanupRef.current = () => {
              cleanupOutline();
              cleanupTables();
              irRoot?.removeEventListener('click', onDiagramClick, true);
            };
            onReadyRef.current?.(instance);
          }
        },
      });
    } catch (error) {
      console.error('[linkmind] Vditor 初始化失败:', error);
    }
    })();

    return () => {
      disposed = true;
      editorCleanupRef.current?.();
      editorCleanupRef.current = null;
      instanceRef.current = null;
      try {
        instance?.destroy();
      } catch (error) {
        console.warn('[linkmind] Vditor 销毁异常:', error);
      }
      // StrictMode 下会挂载两次，必须清空残留节点
      host.innerHTML = '';
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 外部 initialValue 变化时，setValue 同步（不重建实例）
  useEffect(() => {
    const v = instanceRef.current;
    if (!v) return;
    if (v.getValue() !== initialValue) v.setValue(initialValue);
  }, [initialValue]);

  // 保存期间禁用编辑器，避免保存过程中的输入与提交内容不一致
  useEffect(() => {
    const v = instanceRef.current;
    if (!v) return;
    if (disabled) v.disabled();
    else v.enable();
  }, [disabled]);

  return (
    <>
      <div ref={hostRef} className="lm-vditor-editor" />
      {diagramSvg && <DiagramZoomDialog svg={diagramSvg} onClose={() => setDiagramSvg(null)} />}
    </>
  );
}

export default VditorEditor;
