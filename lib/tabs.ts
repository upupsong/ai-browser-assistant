/** 标签页相关的公共函数：等待加载、AI 分组、后台打开、在页面里执行脚本 */

let aiGroupId: number | undefined;

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 等标签页加载完成（最多 timeoutMs），再多等一会让前端渲染 */
export function waitForTabLoad(tabId: number, timeoutMs = 20000): Promise<void> {
  return new Promise((resolve) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      browser.tabs.onUpdated.removeListener(listener);
      setTimeout(resolve, 600);
    };
    const listener = (id: number, info: { status?: string }) => {
      if (id === tabId && info.status === 'complete') finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    browser.tabs.onUpdated.addListener(listener);
  });
}

/** 把标签页放进名为 "AI" 的分组；分组失败（如浏览器不支持）不影响主流程 */
export async function addToAiGroup(tabId: number, windowId: number): Promise<void> {
  try {
    if (aiGroupId !== undefined) {
      const g = await browser.tabGroups.get(aiGroupId).catch(() => undefined);
      if (!g || g.windowId !== windowId) aiGroupId = undefined;
    }
    aiGroupId = await browser.tabs.group(
      aiGroupId === undefined ? { tabIds: [tabId] } : { tabIds: [tabId], groupId: aiGroupId },
    );
    await browser.tabGroups.update(aiGroupId, { title: 'AI', color: 'cyan' });
  } catch (e) {
    console.warn('分组失败', e);
  }
}

export async function openInBackground(url: string): Promise<{ id: number; title: string; url: string }> {
  const win = await browser.windows.getCurrent();
  const tab = await browser.tabs.create({ url, active: false, windowId: win.id });
  const loaded = waitForTabLoad(tab.id!);
  await addToAiGroup(tab.id!, win.id!);
  await loaded;
  const t = await browser.tabs.get(tab.id!);
  return { id: t.id!, title: t.title ?? '', url: t.url ?? url };
}

/** 没给 tab_id 时用用户当前正在看的标签页 */
export async function resolveTabId(tabId?: number): Promise<number> {
  if (tabId !== undefined) return tabId;
  const [active] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!active?.id) throw new Error('没有找到当前标签页');
  return active.id;
}

/** 在页面中执行函数。函数会被序列化后注入页面，不能引用外部变量。 */
export async function runInTab<A extends unknown[], R>(tabId: number, func: (...args: A) => R, args: A): Promise<R> {
  try {
    const [res] = await browser.scripting.executeScript({ target: { tabId }, func, args });
    return res?.result as R;
  } catch (e) {
    const tab = await browser.tabs.get(tabId).catch(() => undefined);
    throw new Error(
      `无法在 ${tab?.url ?? `#${tabId}`} 中执行脚本（浏览器内置页面和扩展商店不允许）：${(e as Error).message}`,
    );
  }
}
