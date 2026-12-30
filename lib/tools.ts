import * as control from './browserControl';
import { openInBackground, resolveTabId, runInTab, waitForTabLoad } from './tabs';
import type { ModelConfig, SearchEngine, Settings, ToolCall, ToolOutput } from './types';

const fn = (name: string, description: string, properties: object = {}, required: string[] = []) => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object', properties, required } },
});

const TAB_ID = { tab_id: { type: 'integer', description: '标签页 ID；不传则为用户当前正在看的标签页' } };
const ELEMENT_ID = { element_id: { type: 'integer', description: 'list_elements 返回的元素编号' } };

/** 只读工具：搜索、打开、读取 */
const READ_TOOLS = [
  fn('web_search', '用搜索引擎搜索网页，返回结果列表（标题、链接、摘要）。需要最新信息或不确定的事实时使用。',
    { query: { type: 'string', description: '搜索关键词' } }, ['query']),
  fn('open_page', '在后台标签页（AI 分组）中打开一个网页，返回 tab_id 和标题。之后用 read_page 读取内容。',
    { url: { type: 'string', description: '完整的 http(s) 地址' } }, ['url']),
  fn('read_page', '读取标签页的正文文本。', TAB_ID),
  fn('list_tabs', '列出当前窗口所有标签页的 tab_id、标题和地址。'),
];

/** 操作网页的工具（通过 chrome.debugger） */
const CONTROL_TOOLS = [
  fn('list_elements', '列出页面上可点击 / 可输入的元素及其编号。点击或输入前先调用它拿到 element_id。', TAB_ID),
  fn('click', '点击页面上的元素。', { ...TAB_ID, ...ELEMENT_ID }, ['element_id']),
  fn('type_text', '在输入框中输入文字（下拉框 select 则按文字选择选项）。',
    {
      ...TAB_ID,
      ...ELEMENT_ID,
      text: { type: 'string', description: '要输入的文字' },
      clear: { type: 'boolean', description: '是否先清空原有内容，默认 true' },
      submit: { type: 'boolean', description: '输入后是否按回车提交，默认 false' },
    }, ['element_id', 'text']),
  fn('press_key', '向页面发送一个按键。', { ...TAB_ID, key: { type: 'string', enum: control.KEY_NAMES } }, ['key']),
  fn('scroll', '上下滚动一屏，用于加载更多内容或查看下方元素。',
    { ...TAB_ID, direction: { type: 'string', enum: ['up', 'down'] } }, ['direction']),
];

const SCREENSHOT_TOOL = fn('screenshot', '截取标签页可视区域的图片，用于查看页面布局、图片、验证码等文字读不到的内容。', TAB_ID);

/** 会改变网页状态的工具，审批模式为"操作需审批"时要用户确认 */
export const ACTION_TOOLS = new Set(['click', 'type_text', 'press_key']);

export function getToolDefs(model: ModelConfig): object[] | undefined {
  if (!model.supportsTools) return undefined;
  return [...READ_TOOLS, ...CONTROL_TOOLS, ...(model.supportsVision ? [SCREENSHOT_TOOL] : [])];
}

// ---------- 搜索与读取 ----------

const PAGE_TEXT_LIMIT = 15000;

const SEARCH_URLS: Record<SearchEngine, (q: string) => string> = {
  bing: (q) => `https://www.bing.com/search?q=${encodeURIComponent(q)}`,
  duckduckgo: (q) => `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`,
  google: (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`,
  baidu: (q) => `https://www.baidu.com/s?wd=${encodeURIComponent(q)}`,
};

let searchTabId: number | undefined;

/** 搜索复用同一个标签页，避免每次搜索都多开一个 */
async function openSearchTab(url: string): Promise<number> {
  if (searchTabId !== undefined) {
    const existing = await browser.tabs.get(searchTabId).catch(() => undefined);
    if (existing) {
      const loaded = waitForTabLoad(searchTabId);
      await browser.tabs.update(searchTabId, { url });
      await loaded;
      return searchTabId;
    }
  }
  const t = await openInBackground(url);
  searchTabId = t.id;
  return t.id;
}

// 注入到网页里执行的函数：会被序列化后在网页中运行，不能引用外部变量。

function extractPageText(maxChars: number) {
  const pick = document.querySelector('article, main, [role=main]') as HTMLElement | null;
  let text = pick?.innerText ?? '';
  if (text.trim().length < 200) text = document.body?.innerText ?? '';
  text = text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return {
    title: document.title,
    url: location.href,
    text: text.slice(0, maxChars),
    truncated: text.length > maxChars,
  };
}

function extractSearchResults(engine: string) {
  const out: { title: string; url: string; snippet: string }[] = [];
  const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
  const push = (a: Element | null, title?: string | null, snippet?: string | null) => {
    const href = (a as HTMLAnchorElement | null)?.href;
    if (!href || !/^https?:/.test(href)) return;
    let url = href;
    try {
      const u = new URL(href);
      const uddg = u.searchParams.get('uddg'); // DuckDuckGo 跳转链接
      const bingU = u.searchParams.get('u'); // Bing 跳转链接：u=a1 + base64url(真实地址)
      if (uddg) url = uddg;
      else if (u.hostname.endsWith('bing.com') && u.pathname === '/ck/a' && bingU?.startsWith('a1')) {
        const b64 = bingU.slice(2).replace(/-/g, '+').replace(/_/g, '/');
        const decoded = new TextDecoder().decode(Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)));
        if (/^https?:\/\//.test(decoded)) url = decoded;
      }
    } catch {}
    out.push({ title: clean(title ?? a!.textContent), url, snippet: clean(snippet).slice(0, 300) });
  };

  if (engine === 'bing') {
    document.querySelectorAll('#b_results > li.b_algo').forEach((li) => {
      const a = li.querySelector('h2 a');
      push(a, a?.textContent, li.querySelector('.b_caption p, p')?.textContent);
    });
  } else if (engine === 'duckduckgo') {
    document.querySelectorAll('.result').forEach((r) => {
      const a = r.querySelector('a.result__a');
      push(a, a?.textContent, r.querySelector('.result__snippet')?.textContent);
    });
  } else if (engine === 'google') {
    document.querySelectorAll('#search a:has(h3)').forEach((a) => {
      push(a, a.querySelector('h3')?.textContent, '');
    });
  } else if (engine === 'baidu') {
    document.querySelectorAll('#content_left .result, #content_left .result-op').forEach((r) => {
      const a = r.querySelector('h3 a');
      push(a, a?.textContent, r.textContent?.replace(a?.textContent ?? '', ''));
    });
  }
  return out.slice(0, 10);
}

async function webSearch(query: string, engine: SearchEngine) {
  const tabId = await openSearchTab(SEARCH_URLS[engine](query));
  const results = await runInTab(tabId, extractSearchResults, [engine]);
  if (results?.length) return { engine, query, results };
  // 结构没识别出来（改版、验证码等），退回整页文本
  const page = await runInTab(tabId, extractPageText, [4000]);
  return { engine, query, note: '未能解析搜索结果，以下是搜索页原始文本', page };
}

async function openPage(url: string) {
  if (!/^https?:\/\//i.test(url)) throw new Error('只支持 http(s) 地址');
  const t = await openInBackground(url);
  return { tab_id: t.id, title: t.title, url: t.url };
}

export async function readPage(tabId?: number, maxChars = PAGE_TEXT_LIMIT) {
  const id = await resolveTabId(tabId);
  const tab = await browser.tabs.get(id);
  if (tab.discarded || tab.status === 'unloaded') {
    // 被浏览器休眠的标签页（Edge 的"睡眠标签页"）没有页面内容，先重新加载
    const loaded = waitForTabLoad(id, 15000);
    await browser.tabs.reload(id);
    await loaded;
  } else if (tab.status !== 'complete') {
    await waitForTabLoad(id, 10000);
  }
  return { tab_id: id, ...(await runInTab(id, extractPageText, [maxChars])) };
}

async function listTabs() {
  const tabs = await browser.tabs.query({ currentWindow: true });
  return tabs.map((t) => ({ tab_id: t.id, title: t.title, url: t.url, active: t.active }));
}

// ---------- 分发 ----------

const optInt = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : Number(v));

function parseArgs(call: ToolCall): any {
  try {
    return JSON.parse(call.function.arguments || '{}') ?? {};
  } catch {
    throw new Error(`参数不是合法 JSON：${call.function.arguments}`);
  }
}

export async function executeTool(call: ToolCall, settings: Settings): Promise<ToolOutput> {
  const args = parseArgs(call);
  const tabId = optInt(args.tab_id);
  const elementId = optInt(args.element_id);
  const needElement = () => {
    if (elementId === undefined) throw new Error('缺少 element_id，请先调用 list_elements');
    return elementId;
  };

  let result: unknown;
  switch (call.function.name) {
    case 'web_search':
      result = await webSearch(String(args.query ?? ''), settings.searchEngine);
      break;
    case 'open_page':
      result = await openPage(String(args.url ?? ''));
      break;
    case 'read_page':
      result = await readPage(tabId);
      break;
    case 'list_tabs':
      result = await listTabs();
      break;
    case 'list_elements':
      return { text: await control.listElements(tabId) };
    case 'click':
      result = await control.click(tabId, needElement());
      break;
    case 'type_text':
      result = await control.typeText(tabId, needElement(), String(args.text ?? ''), args.clear !== false, args.submit === true);
      break;
    case 'press_key':
      result = await control.pressKey(tabId, String(args.key ?? ''));
      break;
    case 'scroll':
      result = await control.scroll(tabId, args.direction === 'up' ? 'up' : 'down');
      break;
    case 'screenshot':
      return control.screenshot(tabId);
    default:
      throw new Error(`未知工具：${call.function.name}`);
  }
  return { text: JSON.stringify(result) };
}

/** 界面上显示的工具调用描述 */
export function describeToolCall(call: ToolCall): string {
  let a: any = {};
  try {
    a = JSON.parse(call.function.arguments || '{}') ?? {};
  } catch {}
  const tab = a.tab_id ? ` #${a.tab_id}` : '';
  switch (call.function.name) {
    case 'web_search':
      return `搜索「${a.query ?? ''}」`;
    case 'open_page':
      return `打开页面 ${a.url ?? ''}`;
    case 'read_page':
      return a.tab_id ? `读取页面 #${a.tab_id}` : '读取当前页面';
    case 'list_tabs':
      return '列出标签页';
    case 'list_elements':
      return `查看可操作元素${tab}`;
    case 'click':
      return `点击元素 [${a.element_id}]${tab}`;
    case 'type_text':
      return `在 [${a.element_id}] 输入「${a.text ?? ''}」${a.submit ? '并回车' : ''}${tab}`;
    case 'press_key':
      return `按键 ${a.key}${tab}`;
    case 'scroll':
      return `${a.direction === 'up' ? '向上' : '向下'}滚动${tab}`;
    case 'screenshot':
      return `截图${tab}`;
    default:
      return call.function.name;
  }
}
