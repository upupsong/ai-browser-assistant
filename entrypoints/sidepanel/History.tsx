import { useEffect, useState } from 'react';

import { clearConversations, deleteConversation, listConversations, type ConversationMeta } from '@/lib/history';
import { ArrowLeftIcon } from './icons';

interface Props {
  currentId: string | null;
  onOpen(id: string): void;
  onBack(): void;
  /** 删除了对话；'all' 表示全部清空 */
  onDeleted(ids: string[] | 'all'): void;
}

function formatTime(t: number): string {
  const d = new Date(t);
  const now = new Date();
  const hm = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return hm;
  const yesterday = new Date(now.getTime() - 86400000);
  if (d.toDateString() === yesterday.toDateString()) return `昨天 ${hm}`;
  return d.toLocaleDateString();
}

export default function HistoryView({ currentId, onOpen, onBack, onDeleted }: Props) {
  const [items, setItems] = useState<ConversationMeta[] | null>(null);
  const [filter, setFilter] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    listConversations().then(setItems);
  }, []);

  const remove = async (id: string) => {
    await deleteConversation(id);
    setItems((prev) => prev?.filter((m) => m.id !== id) ?? null);
    onDeleted([id]);
  };

  const clearAll = async () => {
    if (!confirmClear) return setConfirmClear(true);
    await clearConversations();
    setItems([]);
    setConfirmClear(false);
    onDeleted('all');
  };

  const shown = (items ?? []).filter((m) => m.title.toLowerCase().includes(filter.trim().toLowerCase()));

  return (
    <div className="app">
      <header className="header">
        <button className="tool-button" title="返回" onClick={onBack}>
          <ArrowLeftIcon />
        </button>
        <span className="title">历史对话</span>
        {!!items?.length && (
          <button className={confirmClear ? 'danger' : ''} onClick={clearAll} onBlur={() => setConfirmClear(false)}>
            {confirmClear ? '确认清空？' : '清空全部'}
          </button>
        )}
      </header>
      <div className="history">
        <input className="history-search" placeholder="搜索标题" value={filter} onChange={(e) => setFilter(e.target.value)} />
        {items && !items.length && <div className="empty">还没有历史对话</div>}
        {shown.map((m) => (
          <div
            key={m.id}
            className={`history-item ${m.id === currentId ? 'current' : ''}`}
            onClick={() => onOpen(m.id)}
          >
            <div className="history-title">{m.title}</div>
            <div className="history-time">{formatTime(m.updatedAt)}</div>
            <button
              className="icon history-delete"
              title="删除"
              onClick={(e) => {
                e.stopPropagation();
                void remove(m.id);
              }}
            >
              ✕
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
