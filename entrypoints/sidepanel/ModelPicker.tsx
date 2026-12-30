import { useEffect, useRef, useState } from 'react';

import { currentLevel, DEFAULT_LEVEL, thinkingLevels } from '@/lib/thinking';
import type { ModelConfig } from '@/lib/types';
import { ChevronDownIcon } from './icons';

interface Props {
  models: ModelConfig[];
  active: ModelConfig | undefined;
  onSelectModel(id: string): void;
  /** level 为 undefined 表示"默认" */
  onSetLevel(modelId: string, level: string | undefined): void;
}

/** 输入框下方的模型按钮：点开后选模型、调思考强度（仿 Kimi） */
export default function ModelPicker({ models, active, onSelectModel, onSetLevel }: Props) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // 点弹层外面时关闭
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!active) return null;
  const levels = thinkingLevels(active);
  const level = currentLevel(active);

  return (
    <div className="model-picker" ref={rootRef}>
      <button className="model-button" title={active.model} onClick={() => setOpen(!open)}>
        <span className="model-button-name">{active.name}</span>
        {level && <span className="model-button-level">· 思考{level.label}</span>}
        <ChevronDownIcon size={14} className="chevron" />
      </button>
      {open && (
        <div className="model-menu">
          {models.map((m) => (
            <div
              key={m.id}
              className={`model-menu-item ${m.id === active.id ? 'selected' : ''}`}
              onClick={() => onSelectModel(m.id)}
            >
              <div className="model-menu-text">
                <div>{m.name}</div>
                <div className="model-menu-id">{m.model}</div>
              </div>
              {m.id === active.id && <span className="check">✓</span>}
            </div>
          ))}
          <div className="model-menu-divider" />
          <div className="model-menu-row">
            <span>思考强度</span>
            {levels.length ? (
              <div className="segmented">
                {[{ key: DEFAULT_LEVEL, label: '默认' }, ...levels].map((l) => {
                  const selected = (level?.key ?? DEFAULT_LEVEL) === l.key;
                  return (
                    <button
                      key={l.key}
                      className={selected ? 'selected' : ''}
                      onClick={() => onSetLevel(active.id, l.key === DEFAULT_LEVEL ? undefined : l.key)}
                    >
                      {l.label}
                    </button>
                  );
                })}
              </div>
            ) : (
              <span className="hint">这个模型不支持调节</span>
            )}
          </div>
          <div className="model-menu-hint">“默认”不传思考参数，由模型自己决定。对话中途换档会让服务商的缓存失效。</div>
        </div>
      )}
    </div>
  );
}
