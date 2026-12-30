/**
 * 用 chrome.debugger（Chrome DevTools Protocol）操作网页：点击、输入、按键、滚动、截图。
 *
 * 和直接在页面里调用 el.click() 的区别：CDP 的 Input.* 命令产生的是浏览器层面的真实输入事件
 * （event.isTrusted === true），网页无法和用户手动操作区分开，React/Vue 等框架的输入框也能正常响应。
 *
 * 元素定位：list_elements 给页面上可交互的元素打上 data-ai-el="编号" 属性并返回列表，
 * 模型用编号指定要操作的元素；执行时再在页面里按编号找到元素、算出中心坐标，交给 CDP 点击。
 */
import { cdp } from './debugger';
import { addToAiGroup, resolveTabId, runInTab, sleep, waitForTabLoad } from './tabs';

const MAX_ELEMENTS = 150;

// ---------- 注入到网页里执行的函数（不能引用外部变量） ----------

function collectElements(max: number) {
  document.querySelectorAll('[data-ai-el]').forEach((e) => e.removeAttribute('data-ai-el'));
  const selector = [
    'a[href]', 'button', 'input:not([type=hidden])', 'textarea', 'select', 'summary',
    '[role=button]', '[role=link]', '[role=tab]', '[role=menuitem]', '[role=checkbox]',
    '[role=radio]', '[role=option]', '[role=switch]', '[role=combobox]', '[role=textbox]',
    '[contenteditable=""]', '[contenteditable=true]', '[onclick]',
  ].join(',');
  const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
  const lines: string[] = [];
  let total = 0;
  for (const node of Array.from(document.querySelectorAll(selector))) {
    const el = node as HTMLElement;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    const st = getComputedStyle(el);
    if (st.visibility === 'hidden' || st.display === 'none' || el.closest('[aria-hidden=true]')) continue;
    if ((el as HTMLInputElement).disabled) continue;
    total++;
    if (lines.length >= max) continue;

    const id = lines.length + 1;
    el.setAttribute('data-ai-el', String(id));
    const tag = el.tagName.toLowerCase();
    const input = el as HTMLInputElement;
    const isField = tag === 'input' || tag === 'textarea' || tag === 'select';
    let desc = tag === 'input' ? `input[${input.type}]` : tag;
    const role = el.getAttribute('role');
    if (role) desc += ` role=${role}`;
    const label = clean(
      el.getAttribute('aria-label') ||
        (isField ? '' : el.innerText) ||
        el.getAttribute('title') ||
        el.querySelector('img')?.getAttribute('alt') ||
        '',
    ).slice(0, 80);
    if (label) desc += ` "${label}"`;
    if (tag === 'input' || tag === 'textarea') {
      if (input.placeholder) desc += ` placeholder="${clean(input.placeholder).slice(0, 40)}"`;
      if (input.value && input.type !== 'password') desc += ` value="${clean(input.value).slice(0, 40)}"`;
      if (input.type === 'checkbox' || input.type === 'radio') desc += input.checked ? ' [已选中]' : ' [未选中]';
    }
    if (tag === 'select') desc += ` value="${clean((el as HTMLSelectElement).selectedOptions[0]?.text)}"`;
    if (tag === 'a') {
      const href = el.getAttribute('href') ?? '';
      if (href && !href.startsWith('javascript')) desc += ` -> ${(el as HTMLAnchorElement).href.slice(0, 100)}`;
    }
    const inView = r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
    if (!inView) desc += ' (不在可视区域)';
    lines.push(`[${id}] ${desc}`);
  }
  return { title: document.title, url: location.href, elements: lines, total };
}

function locateElement(id: number) {
  const el = document.querySelector(`[data-ai-el="${id}"]`) as HTMLElement | null;
  if (!el) return null;
  el.scrollIntoView({ block: 'center', inline: 'center' });
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  // 检查点击位置最上层是不是这个元素（可能被弹窗、Cookie 横幅挡住）
  const top = document.elementFromPoint(x, y);
  let covered: string | undefined;
  if (top && top !== el && !el.contains(top) && !top.contains(el)) {
    covered = `${top.tagName.toLowerCase()} "${(top.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)}"`;
  }
  return { x, y, tag: el.tagName.toLowerCase(), covered };
}

function selectContents(id: number) {
  const el = document.querySelector(`[data-ai-el="${id}"]`) as (HTMLElement & { select?: () => void }) | null;
  if (!el) return false;
  el.focus();
  if (typeof el.select === 'function') el.select();
  else if (el.isContentEditable) {
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  }
  return true;
}

function setSelectOption(id: number, text: string) {
  const el = document.querySelector(`[data-ai-el="${id}"]`) as HTMLSelectElement | null;
  if (!el) return { ok: false, options: [] as string[] };
  const opts = Array.from(el.options);
  const t = text.trim();
  const opt = opts.find((o) => o.text.trim() === t || o.value === t) ?? opts.find((o) => o.text.includes(t));
  if (!opt) return { ok: false, options: opts.map((o) => o.text.trim()).slice(0, 30) };
  el.value = opt.value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return { ok: true, selected: opt.text.trim(), options: [] as string[] };
}

function readValue(id: number) {
  const el = document.querySelector(`[data-ai-el="${id}"]`) as HTMLInputElement | null;
  if (!el) return null;
  return 'value' in el ? String(el.value).slice(0, 200) : (el as HTMLElement).innerText.slice(0, 200);
}

function scrollPage(direction: number) {
  // 从页面中央的元素往上找第一个能滚动的容器，找不到就滚动整个页面
  const root = document.scrollingElement ?? document.documentElement;
  let el: Element | null = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
  while (el && el !== root) {
    const st = getComputedStyle(el);
    if (/(auto|scroll|overlay)/.test(st.overflowY) && el.scrollHeight > el.clientHeight + 1) break;
    el = el.parentElement;
  }
  const target = el ?? root;
  const before = target.scrollTop;
  target.scrollBy({ top: direction * Math.max(200, target.clientHeight * 0.8), behavior: 'instant' });
  return {
    scroll_top: Math.round(target.scrollTop),
    scroll_height: target.scrollHeight,
    viewport_height: target.clientHeight,
    moved: Math.round(target.scrollTop - before),
  };
}

// ---------- CDP 输入 ----------

async function mouseClick(tabId: number, x: number, y: number) {
  await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
}

const KEYS: Record<string, { key: string; code: string; keyCode: number; text?: string }> = {
  Enter: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' },
  Tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
  Escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
  Backspace: { key: 'Backspace', code: 'Backspace', keyCode: 8 },
  Delete: { key: 'Delete', code: 'Delete', keyCode: 46 },
  Space: { key: ' ', code: 'Space', keyCode: 32, text: ' ' },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  PageUp: { key: 'PageUp', code: 'PageUp', keyCode: 33 },
  PageDown: { key: 'PageDown', code: 'PageDown', keyCode: 34 },
  Home: { key: 'Home', code: 'Home', keyCode: 36 },
  End: { key: 'End', code: 'End', keyCode: 35 },
};
export const KEY_NAMES = Object.keys(KEYS);

async function dispatchKey(tabId: number, name: string) {
  const k = KEYS[name];
  if (!k) throw new Error(`不支持的按键 ${name}，可用：${KEY_NAMES.join(', ')}`);
  const base = { key: k.key, code: k.code, windowsVirtualKeyCode: k.keyCode, nativeVirtualKeyCode: k.keyCode };
  // 有字符输出的键用 keyDown（会产生输入），否则用 rawKeyDown
  await cdp(tabId, 'Input.dispatchKeyEvent', {
    ...base,
    type: k.text ? 'keyDown' : 'rawKeyDown',
    ...(k.text ? { text: k.text, unmodifiedText: k.text } : {}),
  });
  await cdp(tabId, 'Input.dispatchKeyEvent', { ...base, type: 'keyUp' });
}

/** 操作后等一下：如果触发了页面跳转，等新页面加载完 */
async function settle(tabId: number) {
  await sleep(700);
  const t = await browser.tabs.get(tabId).catch(() => undefined);
  if (t?.status === 'loading') await waitForTabLoad(tabId, 15000);
}

async function pageState(tabId: number) {
  const t = await browser.tabs.get(tabId);
  return { tab_id: tabId, url: t.url, title: t.title };
}

const STALE_HINT = '页面可能已变化，元素编号会失效，继续操作前请重新调用 list_elements';

async function locate(tabId: number, elementId: number) {
  const pos = await runInTab(tabId, locateElement, [elementId]);
  if (!pos) throw new Error(`找不到元素 [${elementId}]。${STALE_HINT}`);
  return pos;
}

// ---------- 工具实现 ----------

export async function listElements(tabId?: number) {
  const id = await resolveTabId(tabId);
  const r = await runInTab(id, collectElements, [MAX_ELEMENTS]);
  const more = r.total > r.elements.length ? `\n（共 ${r.total} 个，只列出前 ${r.elements.length} 个）` : '';
  return `tab_id: ${id}\n标题：${r.title}\n地址：${r.url}\n可交互元素：\n${r.elements.join('\n')}${more}`;
}

export async function click(tabId: number | undefined, elementId: number) {
  const id = await resolveTabId(tabId);
  const pos = await locate(id, elementId);
  const tab = await browser.tabs.get(id);

  // 点击可能会打开新标签页（target=_blank），收集起来放进 AI 分组
  const newTabs: number[] = [];
  const onCreated: Parameters<typeof browser.tabs.onCreated.addListener>[0] = (t) => {
    if (t.openerTabId === id && t.id !== undefined) newTabs.push(t.id);
  };
  browser.tabs.onCreated.addListener(onCreated);
  try {
    await mouseClick(id, pos.x, pos.y);
    await settle(id);
  } finally {
    browser.tabs.onCreated.removeListener(onCreated);
  }
  for (const t of newTabs) await addToAiGroup(t, tab.windowId);

  return {
    clicked: elementId,
    ...(pos.covered ? { warning: `点击位置被 ${pos.covered} 挡住，可能点到了遮挡物` } : {}),
    ...(await pageState(id)),
    ...(newTabs.length ? { new_tab_ids: newTabs } : {}),
    hint: STALE_HINT,
  };
}

export async function typeText(
  tabId: number | undefined,
  elementId: number | undefined,
  text: string,
  clear: boolean,
  submit: boolean,
) {
  const id = await resolveTabId(tabId);
  if (elementId !== undefined) {
    const pos = await locate(id, elementId);
    if (pos.tag === 'select') {
      const r = await runInTab(id, setSelectOption, [elementId, text]);
      if (!r.ok) throw new Error(`下拉框里没有「${text}」，可选项：${r.options.join(' / ')}`);
      return { selected: r.selected, ...(await pageState(id)) };
    }
    await mouseClick(id, pos.x, pos.y); // 先点一下让输入框获得焦点
    if (clear) await runInTab(id, selectContents, [elementId]); // 选中原有内容，insertText 会替换掉
  }
  await cdp(id, 'Input.insertText', { text });
  if (submit) {
    await dispatchKey(id, 'Enter');
    await settle(id);
  }
  const value = elementId !== undefined && !submit ? await runInTab(id, readValue, [elementId]) : undefined;
  return {
    typed: text,
    ...(value !== undefined && value !== null ? { current_value: value } : {}),
    ...(await pageState(id)),
    ...(submit ? { hint: STALE_HINT } : {}),
  };
}

export async function pressKey(tabId: number | undefined, key: string) {
  const id = await resolveTabId(tabId);
  await dispatchKey(id, key);
  await settle(id);
  return { pressed: key, ...(await pageState(id)) };
}

export async function scroll(tabId: number | undefined, direction: 'up' | 'down') {
  const id = await resolveTabId(tabId);
  // 用页面脚本滚动：后台标签页不处理 CDP 的鼠标滚轮事件
  const r = await runInTab(id, scrollPage, [direction === 'up' ? -1 : 1]);
  await sleep(500); // 给无限滚动的页面一点时间加载新内容
  return {
    scrolled: direction,
    ...r,
    ...(r.moved === 0 ? { note: direction === 'up' ? '已经在顶部' : '已经到底，没有更多内容' } : {}),
    hint: STALE_HINT,
  };
}

export async function screenshot(tabId?: number): Promise<{ text: string; image: string }> {
  const id = await resolveTabId(tabId);
  const r = await cdp<{ data: string }>(id, 'Page.captureScreenshot', { format: 'jpeg', quality: 60 });
  const state = await pageState(id);
  return { text: `已截取 ${state.title} 的可视区域截图，见下一条消息。`, image: `data:image/jpeg;base64,${r.data}` };
}
