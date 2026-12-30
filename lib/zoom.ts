/** 侧边栏界面缩放：对根元素设置 CSS zoom，整个界面（含弹层）按比例放大缩小，布局仍然撑满侧边栏 */

export const MIN_ZOOM = 0.8;
export const MAX_ZOOM = 1.5;
export const ZOOM_STEP = 0.1;

export function clampZoom(z: number): number {
  const v = Math.round((Number.isFinite(z) ? z : 1) * 10) / 10; // 避免 0.1 累加出 1.2000000002
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v));
}

export function applyZoom(z: number | undefined) {
  document.documentElement.style.zoom = String(clampZoom(z ?? 1));
}
