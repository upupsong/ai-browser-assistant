/**
 * chrome.debugger 的会话管理。
 *
 * attach 之后浏览器会显示"xxx 已开始调试此浏览器"的提示条。
 * 用户点提示条上的"取消"会强制断开，此后本次任务不再自动重新连接。
 */

const PROTOCOL_VERSION = '1.3';
const attached = new Set<number>();
let canceledByUser = false;
let listening = false;

function ensureListener() {
  if (listening) return;
  listening = true;
  browser.debugger.onDetach.addListener((source, reason) => {
    if (source.tabId === undefined) return;
    attached.delete(source.tabId);
    if (reason === 'canceled_by_user') canceledByUser = true;
  });
}

async function attach(tabId: number) {
  ensureListener();
  if (canceledByUser) throw new Error('用户在提示条上点了"取消"，本次任务不再操作网页');
  if (attached.has(tabId)) return;
  try {
    await browser.debugger.attach({ tabId }, PROTOCOL_VERSION);
  } catch (e) {
    const msg = (e as Error).message ?? String(e);
    // 例如上一次任务没断开，或者扩展重载后会话还在
    if (!/already attached/i.test(msg)) throw new Error(`无法调试这个标签页：${msg}`);
  }
  attached.add(tabId);
}

/** 发送一条 Chrome DevTools Protocol 命令，按需自动 attach */
export async function cdp<T = unknown>(tabId: number, method: string, params?: object): Promise<T> {
  await attach(tabId);
  return (await browser.debugger.sendCommand({ tabId }, method, params)) as T;
}

/** 一次任务开始时调用，清除上一次"用户取消"的状态 */
export function resetDebuggerState() {
  canceledByUser = false;
}

/** 断开所有调试会话，提示条随之消失 */
export async function detachAll() {
  const ids = [...attached];
  attached.clear();
  await Promise.all(ids.map((tabId) => browser.debugger.detach({ tabId }).catch(() => {})));
}
