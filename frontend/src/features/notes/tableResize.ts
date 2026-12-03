/**
 * 表格列宽拖拽调整（预览 / 编辑模式共用）。
 *
 * 不向表格 DOM 注入任何节点（避免污染 Vditor 的 Markdown 内容），
 * 而是在鼠标靠近单元格右边缘时，用 body 上的浮动竖条作为拖拽手柄：
 * - 按住拖动：以表头单元格宽度为基准调整当前列；
 * - 双击手柄：恢复该列自适应宽度；
 * - 调整时冻结表格布局（table-layout: fixed）与当前像素宽度，避免整体跳动。
 */
export function enableTableColumnResize(root: HTMLElement): () => void {
  const handle = document.createElement('div');
  handle.className = 'lm-col-resize';
  handle.title = '拖动调整列宽，双击恢复自适应';
  document.body.appendChild(handle);

  let table: HTMLTableElement | null = null;
  let headerCell: HTMLTableCellElement | null = null;
  let columnIndex = -1;
  let drag: { startX: number; startWidth: number } | null = null;

  /** 命中单元格右边缘 8px 区域时返回该单元格 */
  const cellAtEdge = (x: number, y: number): HTMLTableCellElement | null => {
    const element = document.elementFromPoint(x, y) as HTMLElement | null;
    if (!element || element === handle) return null;
    const cell = element.closest('th,td') as HTMLTableCellElement | null;
    if (!cell || !root.contains(cell)) return null;
    const rect = cell.getBoundingClientRect();
    return rect.right - x <= 8 ? cell : null;
  };

  const hideHandle = (): void => {
    table = null;
    headerCell = null;
    columnIndex = -1;
    handle.style.display = 'none';
  };

  const onMouseMove = (event: MouseEvent): void => {
    // 拖拽中：按水平位移调整表头列宽
    if (drag && headerCell && table) {
      const width = Math.max(60, drag.startWidth + (event.clientX - drag.startX));
      headerCell.style.width = `${width}px`;
      return;
    }
    if (event.buttons !== 0) return;
    if ((event.target as HTMLElement) === handle) return;

    const cell = cellAtEdge(event.clientX, event.clientY);
    if (!cell) {
      hideHandle();
      return;
    }
    const owner = cell.closest('table') as HTMLTableElement | null;
    const row = cell.parentElement as HTMLTableRowElement | null;
    if (!owner || !row) return;
    const index = Array.from(row.cells).indexOf(cell);
    const header = owner.tHead?.rows[0]?.cells[index] ?? cell;

    table = owner;
    headerCell = header;
    columnIndex = index;
    const rect = header.getBoundingClientRect();
    handle.style.display = 'block';
    handle.style.left = `${rect.right - 3}px`;
    handle.style.top = `${rect.top}px`;
    handle.style.height = `${rect.height}px`;
  };

  const onHandleDown = (event: MouseEvent): void => {
    if (!headerCell || !table || event.button !== 0) return;
    event.preventDefault();
    const startWidth = headerCell.getBoundingClientRect().width;
    // Vditor 默认把 table 设为 display:block，table-layout 不生效；
    // 拖拽期间切回标准 table 盒模型，才能按列宽重新分配空间。
    table.style.display = 'table';
    // 冻结表格宽度，拖动时其他列按剩余空间重新分配，不整体跳动
    table.style.width = `${table.getBoundingClientRect().width}px`;
    table.style.tableLayout = 'fixed';
    drag = { startX: event.clientX, startWidth };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  };

  /**
   * 在边缘热区按下鼠标也直接进入拖拽。
   * 手柄只有 7px 宽，而检测热区为 8px，用户常落在手柄左侧的单元格上，
   * 只监听手柄 mousedown 会导致「出现标记但拖不动」。
   */
  const onWindowMouseDown = (event: MouseEvent): void => {
    if (event.button !== 0 || drag) return;
    if ((event.target as HTMLElement) === handle) {
      onHandleDown(event);
      return;
    }
    const cell = cellAtEdge(event.clientX, event.clientY);
    if (!cell) return;
    const owner = cell.closest('table') as HTMLTableElement | null;
    const row = cell.parentElement as HTMLTableRowElement | null;
    if (!owner || !row) return;
    const index = Array.from(row.cells).indexOf(cell);
    table = owner;
    headerCell = owner.tHead?.rows[0]?.cells[index] ?? cell;
    columnIndex = index;
    onHandleDown(event);
  };

  const onMouseUp = (): void => {
    if (!drag) return;
    drag = null;
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
  };

  /** 双击恢复该列自适应，并解除固定布局 */
  const onHandleDoubleClick = (): void => {
    if (!table || columnIndex < 0) return;
    Array.from(table.rows).forEach((row) => {
      const cell = row.cells[columnIndex];
      if (cell) cell.style.width = '';
    });
    table.style.tableLayout = '';
    table.style.width = '';
    // 恢复 Vditor 默认的块级表格（宽度随正文自适应）
    table.style.display = '';
    hideHandle();
  };

  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mouseup', onMouseUp);
  window.addEventListener('mousedown', onWindowMouseDown);
  handle.addEventListener('dblclick', onHandleDoubleClick);

  return () => {
    window.removeEventListener('mousemove', onMouseMove);
    window.removeEventListener('mouseup', onMouseUp);
    window.removeEventListener('mousedown', onWindowMouseDown);
    handle.removeEventListener('dblclick', onHandleDoubleClick);
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    handle.remove();
  };
}
