import { useEffect, useRef } from 'react';

import { hostOf } from '@/lib/mentions';
import type { MentionedTab } from '@/lib/types';

function Favicon({ url }: { url?: string }) {
  if (!url || !/^(https?|data):/.test(url)) return <span className="favicon placeholder" />;
  return (
    <img
      className="favicon"
      src={url}
      alt=""
      onError={(e) => {
        e.currentTarget.style.visibility = 'hidden';
      }}
    />
  );
}

/** 一个标签页小卡片。传了 onRemove 显示删除按钮；点击卡片切换到这个标签页 */
export function TabChip({ tab, onRemove }: { tab: MentionedTab; onRemove?: () => void }) {
  return (
    <span
      className="tab-chip"
      title={`${tab.title}\n${tab.url}`}
      onClick={() => void browser.tabs.update(tab.tabId, { active: true }).catch(() => {})}
    >
      <Favicon url={tab.favIconUrl} />
      <span className="tab-chip-title">{tab.title}</span>
      {onRemove && (
        <button
          className="icon"
          title="移除"
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
        >
          ✕
        </button>
      )}
    </span>
  );
}

interface PickerProps {
  items: (MentionedTab & { active: boolean })[];
  index: number;
  onPick(tab: MentionedTab): void;
  onHover(index: number): void;
}

/** 输入 @ 时弹出的标签页列表 */
export function TabPicker({ items, index, onPick, onHover }: PickerProps) {
  const listRef = useRef<HTMLDivElement>(null);

  // 用方向键移动时，让高亮项保持在可见范围内
  useEffect(() => {
    listRef.current?.children[index + 1]?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  return (
    // mousedown 阻止默认行为：点列表时输入框不失去焦点，否则列表会先因为失焦而关闭
    <div className="tab-picker" ref={listRef} onMouseDown={(e) => e.preventDefault()}>
      <div className="tab-picker-head">选择标签页（↑↓ 选择，Enter 确认，Esc 关闭）</div>
      {items.length === 0 && <div className="tab-picker-empty">没有匹配的标签页</div>}
      {items.map((t, i) => (
        <div
          key={t.tabId}
          className={`tab-picker-item ${i === index ? 'selected' : ''}`}
          onMouseEnter={() => onHover(i)}
          onClick={() => onPick(t)}
        >
          <Favicon url={t.favIconUrl} />
          <span className="tab-picker-title">{t.title}</span>
          <span className="tab-picker-host">{t.active ? '当前' : hostOf(t.url)}</span>
        </div>
      ))}
    </div>
  );
}
