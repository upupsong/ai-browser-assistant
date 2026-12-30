/**
 * 界面主题：浅色 / 深色 / 跟随系统。
 * 在 <html> 上设置 data-theme，样式里的颜色变量据此切换（见 sidepanel/style.css 开头）。
 */
import type { Theme } from './types';

/** 侧边栏打开时先按上次的主题渲染，避免设置还没读出来时闪一下白屏 */
const CACHE_KEY = 'ui-theme';

const darkQuery = () => window.matchMedia('(prefers-color-scheme: dark)');

export function resolveTheme(theme: Theme | undefined, systemDark: boolean): 'light' | 'dark' {
  if (theme === 'light' || theme === 'dark') return theme;
  return systemDark ? 'dark' : 'light';
}

let unlisten: (() => void) | null = null;

export function applyTheme(theme: Theme | undefined) {
  unlisten?.();
  unlisten = null;
  const q = darkQuery();
  const set = () => {
    document.documentElement.dataset.theme = resolveTheme(theme, q.matches);
  };
  set();
  // 跟随系统时，系统切换深浅色也立即跟着变
  if (theme !== 'light' && theme !== 'dark') {
    q.addEventListener('change', set);
    unlisten = () => q.removeEventListener('change', set);
  }
  try {
    localStorage.setItem(CACHE_KEY, theme ?? 'system');
  } catch {}
}

/** 在 React 渲染之前调用 */
export function applyCachedTheme() {
  let cached: string | null = null;
  try {
    cached = localStorage.getItem(CACHE_KEY);
  } catch {}
  applyTheme((cached as Theme | null) ?? 'system');
}
