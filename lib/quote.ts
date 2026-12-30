import type { PendingQuote, Quote, SelectionAction } from './types';

/** 翻译 / 解释按钮直接发送的问题 */
export const ACTION_QUESTIONS: Record<Exclude<SelectionAction, 'ask'>, string> = {
  translate: '翻译这段文字：原文是中文就译成英文，否则译成中文。只输出译文。',
  explain: '解释一下这段内容',
};

/** 只带引用、没写问题时用的默认问题 */
export const DEFAULT_QUESTION = '请解释这段内容';

/** 发给模型的完整内容：引用 + 来源 + 问题 */
export function buildPrompt(quote: Quote, question: string): string {
  return [
    `用户在网页「${quote.title}」(${quote.url}) 中选中了下面这段文字：`,
    '"""',
    quote.text,
    '"""',
    '',
    question,
  ].join('\n');
}

/** 太久以前的引用（例如侧边栏没能打开）不再处理 */
const MAX_AGE_MS = 30_000;

/**
 * 取走后台转交给本窗口侧边栏的引用。
 * 多个窗口各有自己的侧边栏，按 windowId 只取属于自己的。
 */
export async function takePendingQuote(windowId: number): Promise<PendingQuote | null> {
  const r = await browser.storage.session.get('pendingQuote');
  const q = r.pendingQuote as PendingQuote | undefined;
  if (!q || q.windowId !== windowId) return null;
  await browser.storage.session.remove('pendingQuote');
  return Date.now() - q.ts <= MAX_AGE_MS ? q : null;
}
