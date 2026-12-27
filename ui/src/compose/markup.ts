/** 以原图为坐标系。缩放和平移不改动笔迹，副本与查看器使用同一条路径。 */
export type Mark = { tool: 'circle' | 'arrow'; x1: number; y1: number; x2: number; y2: number };
export const markColor = '#ef5928';
export const outlineColor = 'rgba(255,255,255,.9)';
export const lineWidth = (width: number, height: number) => Math.max(1.5, Math.min(width, height) / 200);
export const outlineWidth = (width: number, height: number) => lineWidth(width, height) * 1.55;

export function markPath(mark: Mark, width: number, height: number): string {
  const x = mark.x1 * width, y = mark.y1 * height;
  const tx = mark.x2 * width, ty = mark.y2 * height;
  const dx = tx - x, dy = ty - y;
  if (mark.tool === 'circle') {
    const rx = Math.abs(dx) / 2, ry = Math.abs(dy) / 2, cy = (y + ty) / 2;
    return `M${x} ${cy} A${rx} ${ry} 0 1 1 ${tx} ${cy} A${rx} ${ry} 0 1 1 ${x} ${cy} Z`;
  }
  // 箭头沿曲线末端的切线展开，短箭头的两翼随拖动距离缩小。
  const cx = x + dx / 2 - dy * .08, cy = y + dy / 2 + dx * .08;
  const angle = Math.atan2(ty - cy, tx - cx);
  const wing = Math.min(lineWidth(width, height) * 6, Math.hypot(dx, dy) * .35);
  const tip = (a: number) => `${tx - wing * Math.cos(a)} ${ty - wing * Math.sin(a)}`;
  return `M${x} ${y} Q${cx} ${cy} ${tx} ${ty} M${tip(angle - .51)} L${tx} ${ty} ${tip(angle + .51)}`;
}

export function drawMarks(ctx: CanvasRenderingContext2D, marks: Mark[]) {
  const { width, height } = ctx.canvas;
  ctx.lineCap = ctx.lineJoin = 'round';
  for (const mark of marks) {
    const path = new Path2D(markPath(mark, width, height));
    ctx.strokeStyle = outlineColor;
    ctx.lineWidth = outlineWidth(width, height);
    ctx.stroke(path);
    ctx.strokeStyle = markColor;
    ctx.lineWidth = lineWidth(width, height);
    ctx.stroke(path);
  }
}
