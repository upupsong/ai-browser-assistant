/**
 * 对话历史，存在 chrome.storage.local：
 *   conv:index      对话列表（只有标题和时间，按更新时间倒序）
 *   conv:<id>       单个对话的完整内容
 * 每次保存只写当前对话和索引，不会重写所有对话。
 */
import type { ChatMessage, ToolStatus } from './types';

export interface ConversationMeta {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
}

export interface Conversation extends ConversationMeta {
  messages: ChatMessage[];
  toolStatus: Record<string, ToolStatus>;
}

const INDEX_KEY = 'conv:index';
const MAX_CONVERSATIONS = 200;
const convKey = (id: string) => `conv:${id}`;

// 所有写操作串行执行，避免两次保存同时读改写索引互相覆盖
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => {});
  return run;
}

async function readIndex(): Promise<ConversationMeta[]> {
  const r = await browser.storage.local.get(INDEX_KEY);
  return (r[INDEX_KEY] as ConversationMeta[] | undefined) ?? [];
}

export function listConversations(): Promise<ConversationMeta[]> {
  return readIndex();
}

export async function loadConversation(id: string): Promise<Conversation | null> {
  const r = await browser.storage.local.get(convKey(id));
  const c = r[convKey(id)] as Conversation | undefined;
  if (!c) return null;
  // 上次关闭侧边栏时还在执行的工具，标记为已中断
  const toolStatus = { ...c.toolStatus };
  for (const [k, v] of Object.entries(toolStatus)) {
    if (v === 'pending' || v === 'running') toolStatus[k] = 'interrupted';
  }
  return { ...c, toolStatus };
}

export function saveConversation(c: Conversation): Promise<void> {
  return serial(async () => {
    const meta: ConversationMeta = { id: c.id, title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt };
    const index = [meta, ...(await readIndex()).filter((m) => m.id !== c.id)];
    const removed = index.splice(MAX_CONVERSATIONS); // 超出上限的最旧对话
    await browser.storage.local.set({ [convKey(c.id)]: c, [INDEX_KEY]: index });
    if (removed.length) await browser.storage.local.remove(removed.map((m) => convKey(m.id)));
  });
}

export function deleteConversation(id: string): Promise<void> {
  return serial(async () => {
    const index = (await readIndex()).filter((m) => m.id !== id);
    await browser.storage.local.set({ [INDEX_KEY]: index });
    await browser.storage.local.remove(convKey(id));
  });
}

export function clearConversations(): Promise<void> {
  return serial(async () => {
    const index = await readIndex();
    await browser.storage.local.remove([INDEX_KEY, ...index.map((m) => convKey(m.id))]);
  });
}

/** 用第一条用户消息做标题（跳过 agent 自动附上的截图消息） */
export function makeTitle(messages: ChatMessage[]): string {
  const first = messages.find((m) => m.role === 'user' && (typeof m.content === 'string' || m.display !== undefined));
  if (!first || first.role !== 'user') return '新对话';
  const raw = first.display || first.quote?.text || (typeof first.content === 'string' ? first.content : '');
  const text = (first.quote && first.display ? `${first.display}：${first.quote.text}` : raw).replace(/\s+/g, ' ').trim();
  return text.slice(0, 40) || '新对话';
}
