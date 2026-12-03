/**
 * Mermaid 渲染配置调优（预览与编辑模式共用）。
 *
 * Vditor 内部会加载 `/vditor/dist/js/mermaid/mermaid.min.js` 并以固定配置
 * 调用 `mermaid.initialize`，流程图连线使用默认曲线、节点间距偏小，
 * 复杂图容易出现连线交叉、贴边、绕行不清晰。
 *
 * 这里在其初始化前预加载 Mermaid 并包装 `initialize`，合并我们需要的配置：
 * - flowchart: 平滑曲线（basis）、加大节点/层级间距、增加图内边距；
 * - sequence: 加大参与者与消息间距；
 * 其余 Vditor 传入的配置（securityLevel、useMaxWidth 等）保持不变。
 */

/** 各图类型的默认覆盖项：平滑曲线 + 适度留白，兼顾美观与连线清晰度 */
const FLOWCHART_OVERRIDES = {
  curve: 'basis',
  nodeSpacing: 55,
  rankSpacing: 65,
  diagramPadding: 10,
} as const;

const SEQUENCE_OVERRIDES = {
  actorMargin: 60,
  messageMargin: 40,
} as const;

interface MermaidLike {
  initialize: (config?: Record<string, unknown>) => void;
  __linkmindTuned?: boolean;
}

interface MermaidConfigLike {
  flowchart?: Record<string, unknown>;
  sequence?: Record<string, unknown>;
  [key: string]: unknown;
}

declare global {
  interface Window {
    mermaid?: MermaidLike;
  }
}

/** 对已加载的 Mermaid 打补丁；返回是否已可用 */
function applyMermaidTuning(): boolean {
  const mermaid = window.mermaid;
  if (!mermaid) return false;
  if (mermaid.__linkmindTuned) return true;
  mermaid.__linkmindTuned = true;

  const originalInitialize = mermaid.initialize.bind(mermaid);
  mermaid.initialize = (config: MermaidConfigLike = {}): void => {
    originalInitialize({
      ...config,
      flowchart: { ...(config.flowchart ?? {}), ...FLOWCHART_OVERRIDES },
      sequence: { ...(config.sequence ?? {}), ...SEQUENCE_OVERRIDES },
    });
  };
  return true;
}

/**
 * 确保 Mermaid 已加载并完成配置补丁。
 * 需在 Vditor 开始渲染 Markdown 之前 await，保证首次渲染即使用调优后的配置。
 */
export function ensureMermaidTuned(): Promise<void> {
  if (applyMermaidTuning()) return Promise.resolve();

  return new Promise((resolve) => {
    const existing = document.getElementById('vditorMermaidScript') as HTMLScriptElement | null;
    if (existing) {
      // 脚本已在加载中：轮询等待全局对象出现后补丁
      const startedAt = Date.now();
      const timer = window.setInterval(() => {
        if (applyMermaidTuning() || Date.now() - startedAt > 8000) {
          window.clearInterval(timer);
          resolve();
        }
      }, 30);
      return;
    }

    const script = document.createElement('script');
    script.id = 'vditorMermaidScript';
    script.src = '/vditor/dist/js/mermaid/mermaid.min.js';
    script.async = true;
    script.onload = () => {
      applyMermaidTuning();
      resolve();
    };
    // 资源缺失时不阻塞页面：Vditor 会走自身的加载/报错逻辑
    script.onerror = () => resolve();
    document.head.appendChild(script);
  });
}
