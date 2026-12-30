/** 输入框里的 @ 标签页：候选列表、识别正在输入的 @、发送时读取标签页内容 */
import { readPage } from './tools';
import type { MentionedTab } from './types';

export const MAX_MENTIONED_TABS = 5;
/** 所有附上的标签页正文加起来的上限（字符），按标签页数平分，避免撑爆模型上下文 */
const TOTAL_TEXT_LIMIT = 30000;
const PER_TAB_LIMIT = 15000;

/** 当前窗口的标签页：当前标签页排第一，其余按最近访问排序 */
export async function listCandidateTabs(): Promise<(MentionedTab & { active: boolean })[]> {
  const tabs = await browser.tabs.query({ currentWindow: true });
  return tabs
    .filter((t) => t.id !== undefined && t.url)
    .sort((a, b) => Number(b.active) - Number(a.active) || (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))
    .map((t) => ({ tabId: t.id!, title: t.title || t.url!, url: t.url!, favIconUrl: t.favIconUrl, active: t.active }));
}

/**
 * 光标前面是不是正在输入 "@关键词"。@ 要在开头或空白之后，避免把邮箱地址当成 @。
 * 返回 @ 的位置和关键词。
 */
export function findMention(text: string, caret: number): { start: number; query: string } | null {
  const m = /(^|\s)@([^\s@]*)$/.exec(text.slice(0, caret));
  if (!m) return null;
  return { start: caret - m[2]!.length - 1, query: m[2]! };
}

export function filterTabs<T extends MentionedTab>(tabs: T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return tabs;
  return tabs.filter((t) => t.title.toLowerCase().includes(q) || t.url.toLowerCase().includes(q));
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

/** 发送时读取每个标签页的正文，拼成给模型看的上下文 */
export async function buildTabContext(tabs: MentionedTab[]): Promise<string> {
  const perTab = Math.min(PER_TAB_LIMIT, Math.floor(TOTAL_TEXT_LIMIT / tabs.length));
  const parts = await Promise.all(
    tabs.map(async (t, i) => {
      const head = `[标签页 ${i + 1}] tab_id=${t.tabId} 标题：${t.title}\n地址：${t.url}`;
      try {
        const page = await readPage(t.tabId, perTab);
        return `${head}\n"""\n${page.text}\n"""${page.truncated ? '\n（内容过长，已截断）' : ''}`;
      } catch (e) {
        return `${head}\n（无法读取：${(e as Error).message}）`;
      }
    }),
  );
  return `用户附上了以下标签页的内容（tab_id 可以用于 read_page、list_elements 等工具）：\n\n${parts.join('\n\n')}`;
}

export function defaultTabQuestion(count: number): string {
  return count > 1 ? '总结并对比这些标签页的内容' : '总结一下这个页面';
}
