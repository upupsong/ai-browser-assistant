import type { PendingQuote, SelectionMessage } from '@/lib/types';

export default defineBackground(() => {
  // 点击工具栏上的扩展图标时直接打开侧边栏
  browser.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((e) => console.error('setPanelBehavior failed', e));

  // 网页上的浮动工具栏被点击：打开侧边栏，并把选中的文字转交给它
  browser.runtime.onMessage.addListener((msg: SelectionMessage, sender) => {
    if (msg?.type !== 'selection-action' || !sender.tab) return;
    const windowId = sender.tab.windowId;

    // sidePanel.open 必须在用户点击触发的这次调用里同步执行，前面不能有 await，否则浏览器会拒绝
    browser.sidePanel.open({ windowId }).catch((e) => console.error('sidePanel.open failed', e));

    // 侧边栏可能还没加载完，所以不直接发消息，而是写进 storage.session，由侧边栏读取（已打开的侧边栏会收到变更通知）
    const pending: PendingQuote = {
      action: msg.action,
      text: String(msg.text ?? '').slice(0, 5000),
      title: String(msg.title ?? ''),
      url: String(msg.url ?? ''),
      windowId,
      ts: Date.now(),
    };
    void browser.storage.session.set({ pendingQuote: pending });
  });
});
