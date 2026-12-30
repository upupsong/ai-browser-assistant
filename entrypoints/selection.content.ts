/**
 * 注入到每个网页：选中文字后在旁边显示浮动工具栏（翻译 / 解释 / 问问 AI）。
 * 工具栏放在 Shadow DOM 里，网页的 CSS 影响不到它，它的 CSS 也不会影响网页。
 */
import { isSiteDisabled } from '@/lib/sites';
import { resolveTheme } from '@/lib/theme';
import type { SelectionAction, SelectionMessage, Settings, Theme } from '@/lib/types';

const MAX_TEXT = 5000;
const BAR_HEIGHT = 36;

const CSS = `
.bar {
  position: fixed; z-index: 2147483647; display: none; gap: 2px; padding: 3px;
  background: #fff; border: 1px solid #d0d7de; border-radius: 8px;
  box-shadow: 0 4px 14px rgba(0,0,0,.15);
  font: 13px/1.4 system-ui, -apple-system, 'Segoe UI', 'Microsoft YaHei', sans-serif;
}
.bar.show { display: flex; }
button {
  all: unset; cursor: pointer; padding: 4px 10px; border-radius: 6px; color: #1f2328; white-space: nowrap;
}
button:hover { background: #f0f3f6; }
button.primary { color: #1f6feb; font-weight: 600; }
/* 深色：跟随扩展设置里的界面主题（跟随系统时看系统深浅色） */
.bar.dark { background: #1e2128; border-color: #3a404a; box-shadow: 0 4px 14px rgba(0,0,0,.5); }
.bar.dark button { color: #e6edf3; }
.bar.dark button:hover { background: #2a2f38; }
.bar.dark button.primary { color: #58a6ff; }
`;

export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_idle',
  main() {
    let enabled = true;
    let currentText = '';
    let host: HTMLElement | null = null;
    let bar: HTMLDivElement | null = null;

    // 总开关打开、且当前网站不在禁用列表里时才显示
    const isEnabled = (s: Partial<Settings> | undefined) =>
      s?.selectionToolbar !== false && !isSiteDisabled(location.hostname, s?.toolbarDisabledSites);
    let theme: Theme = 'system';
    const isDark = () => resolveTheme(theme, window.matchMedia('(prefers-color-scheme: dark)').matches) === 'dark';
    const apply = (s: Partial<Settings> | undefined) => {
      enabled = isEnabled(s);
      theme = s?.theme ?? 'system';
      bar?.classList.toggle('dark', isDark());
    };
    browser.storage.local.get('settings').then((r) => apply(r.settings as Partial<Settings> | undefined));
    browser.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.settings) return;
      apply(changes.settings.newValue as Partial<Settings> | undefined);
      if (!enabled) hide();
    });

    /** 第一次需要时才创建工具栏，不用它的页面不会多出任何元素 */
    function ensureBar(): HTMLDivElement {
      if (bar) return bar;
      host = document.createElement('ai-assistant-toolbar');
      const root = host.attachShadow({ mode: 'closed' });
      root.innerHTML = `<style>${CSS}</style><div class="bar">
        <button data-action="translate">翻译</button>
        <button data-action="explain">解释</button>
        <button data-action="ask" class="primary">问问 AI</button>
      </div>`;
      bar = root.querySelector('.bar') as HTMLDivElement;
      // 阻止 mousedown 的默认行为，点按钮时网页上的选中状态不会被清掉
      bar.addEventListener('mousedown', (e) => e.preventDefault());
      bar.addEventListener('click', (e) => {
        const action = (e.target as HTMLElement).closest('button')?.dataset.action as SelectionAction | undefined;
        if (!action || !currentText) return;
        const msg: SelectionMessage = {
          type: 'selection-action',
          action,
          text: currentText.slice(0, MAX_TEXT),
          title: document.title,
          url: location.href,
        };
        // 扩展重新加载后，旧页面里的脚本已失效，发消息会抛错，忽略即可
        browser.runtime.sendMessage(msg).catch(() => {});
        hide();
      });
      document.documentElement.appendChild(host);
      return bar;
    }

    function hide() {
      bar?.classList.remove('show');
      currentText = '';
    }

    function update() {
      const sel = window.getSelection();
      const text = sel?.toString().trim() ?? '';
      if (!enabled || !text || !sel || sel.rangeCount === 0) return hide();
      const rect = sel.getRangeAt(sel.rangeCount - 1).getBoundingClientRect();
      if (!rect.width && !rect.height) return hide();

      const b = ensureBar();
      currentText = text;
      b.classList.toggle('dark', isDark());
      b.classList.add('show');
      const w = b.offsetWidth;
      // 优先放在选区上方，空间不够就放下方
      const top = rect.top - BAR_HEIGHT - 8 >= 0 ? rect.top - BAR_HEIGHT - 8 : rect.bottom + 8;
      const left = Math.min(Math.max(rect.left + rect.width / 2 - w / 2, 8), window.innerWidth - w - 8);
      b.style.top = `${top}px`;
      b.style.left = `${left}px`;
    }

    const fromToolbar = (e: Event) => !!host && e.composedPath().includes(host);

    document.addEventListener('mouseup', (e) => {
      if (!fromToolbar(e)) setTimeout(update, 0); // 等浏览器更新完选区再读
    }, true);
    document.addEventListener('keyup', (e) => {
      if (e.shiftKey || e.key === 'Shift') setTimeout(update, 0); // Shift+方向键选择
    }, true);
    document.addEventListener('mousedown', (e) => {
      if (!fromToolbar(e)) hide();
    }, true);
    window.addEventListener('scroll', () => hide(), true);
  },
});
