import { useEffect, useState, type ReactNode } from 'react';

import { newId, PRESETS } from '@/lib/settings';
import { balanceProvider, fetchBalance } from '@/lib/balance';
import { normalizeSite } from '@/lib/sites';
import { applyTheme } from '@/lib/theme';
import { detectFormat, FORMAT_LABELS, type ThinkingFormat } from '@/lib/thinking';
import type { ApprovalMode, ModelConfig, SearchEngine, Settings, Theme } from '@/lib/types';
import { applyZoom, clampZoom, MAX_ZOOM, MIN_ZOOM, ZOOM_STEP } from '@/lib/zoom';
import {
  ArrowLeftIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  GlobeIcon,
  InfoIcon,
  KeyboardIcon,
  MessageIcon,
  MinusIcon,
  PlusIcon,
  SearchIcon,
  ShieldCheckIcon,
  SunIcon,
  ZoomIcon,
} from './icons';

export const APPROVAL_OPTIONS: [ApprovalMode, string][] = [
  ['actions', '操作网页需审批'],
  ['all', '全部需审批'],
  ['none', '无需审批'],
];

const SEARCH_ENGINES: [SearchEngine, string][] = [
  ['bing', 'Bing'],
  ['baidu', '百度'],
  ['duckduckgo', 'DuckDuckGo'],
  ['google', 'Google'],
];

const THEMES: [Theme, string][] = [
  ['system', '跟随系统'],
  ['light', '浅色'],
  ['dark', '深色'],
];

/** 模型卡片里的余额查询：用卡片里当前填写的地址和 Key，不必先保存 */
function BalanceCheck({ model }: { model: ModelConfig }) {
  const [state, setState] = useState<{ loading?: boolean; text?: string; error?: string; low?: boolean }>({});
  // 地址或 Key 改了，之前的结果就作废
  useEffect(() => setState({}), [model.baseUrl, model.apiKey]);
  if (!balanceProvider(model)) return null;
  const query = async () => {
    setState({ loading: true });
    try {
      const b = await fetchBalance(model);
      setState({ text: b.text, low: b.low });
    } catch (e) {
      setState({ error: (e as Error).message });
    }
  };
  return (
    <div className="balance">
      <button disabled={state.loading} onClick={() => void query()}>
        {state.loading ? '查询中…' : '查询余额'}
      </button>
      {state.text && <span className={state.low ? 'balance-low' : 'balance-ok'}>{state.low ? `余额不足：${state.text}` : state.text}</span>}
      {state.error && <span className="balance-low">{state.error}</span>}
    </div>
  );
}

interface Props {
  settings: Settings;
  onSave(s: Settings): void;
  /** 不保存，回到对话页 */
  onCancel(): void;
}

function validate(s: Settings): string | null {
  for (const m of s.models) {
    if (!m.name.trim() || !m.model.trim()) return '模型的名称和模型 ID 不能为空';
    if (!/^https?:\/\//.test(m.baseUrl.trim())) return `「${m.name}」的 Base URL 需要以 http:// 或 https:// 开头`;
  }
  return null;
}

// ---------- 布局组件 ----------

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="settings-group">
      <h3 className="settings-group-title">{title}</h3>
      <div className="settings-card">{children}</div>
    </section>
  );
}

interface RowProps {
  icon: ReactNode;
  label: string;
  desc?: ReactNode;
  /** 右侧的控件 */
  children?: ReactNode;
  onClick?: () => void;
}

/** 设置卡片里的一行：图标、名称、说明，右侧放控件 */
function Row({ icon, label, desc, children, onClick }: RowProps) {
  const body = (
    <>
      <span className="settings-row-icon">{icon}</span>
      <span className="settings-row-text">
        <span className="settings-row-label">{label}</span>
        {desc && <span className="settings-row-desc">{desc}</span>}
      </span>
      <span className="settings-row-control">{children}</span>
    </>
  );
  return onClick ? (
    <button className="settings-row clickable" onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className="settings-row">{body}</div>
  );
}

/** 右侧的无边框下拉框，样式和输入框旁的审批下拉框一致 */
function InlineSelect<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: [T, string][];
  onChange(v: T): void;
  label: string;
}) {
  return (
    <span className="inline-select">
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map(([v, text]) => (
          <option key={v} value={v}>{text}</option>
        ))}
      </select>
      <ChevronDownIcon size={14} className="chevron" />
    </span>
  );
}

function Switch({ checked, onChange, label }: { checked: boolean; onChange(v: boolean): void; label: string }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={`switch ${checked ? 'on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span className="switch-knob" />
    </button>
  );
}

// ---------- 浏览器信息 ----------

const isEdge = navigator.userAgent.includes(' Edg/');
const SHORTCUTS_URL = isEdge ? 'edge://extensions/shortcuts' : 'chrome://extensions/shortcuts';

/** 读取"唤起侧边栏"当前的快捷键（_execute_action 等同于点击扩展图标） */
async function readShortcut(): Promise<string> {
  const all = await browser.commands.getAll();
  return all.find((c) => c.name === '_execute_action')?.shortcut ?? '';
}

// ---------- 页面 ----------

export default function SettingsView({ settings, onSave, onCancel }: Props) {
  const [s, setS] = useState<Settings>(settings);
  const [preset, setPreset] = useState('0');
  const [error, setError] = useState<string | null>(null);
  /** 有未保存的修改时点了返回，先询问 */
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [shortcut, setShortcut] = useState('');
  const [sitesOpen, setSitesOpen] = useState(false);
  const [siteInput, setSiteInput] = useState('');

  const dirty = JSON.stringify(s) !== JSON.stringify(settings);
  const leave = () => (dirty ? setConfirmLeave(true) : onCancel());
  const patch = (p: Partial<Settings>) => setS((prev) => ({ ...prev, ...p }));

  // 缩放和主题实时预览；离开设置页时恢复成已保存的值（保存后由 App 应用新值）
  useEffect(() => {
    applyZoom(s.uiZoom);
    return () => applyZoom(settings.uiZoom);
  }, [s.uiZoom, settings.uiZoom]);
  useEffect(() => {
    applyTheme(s.theme);
    return () => applyTheme(settings.theme);
  }, [s.theme, settings.theme]);

  // 快捷键在浏览器的设置页里改，回到侧边栏时刷新显示
  useEffect(() => {
    const load = () => void readShortcut().then(setShortcut);
    load();
    window.addEventListener('focus', load);
    document.addEventListener('visibilitychange', load);
    return () => {
      window.removeEventListener('focus', load);
      document.removeEventListener('visibilitychange', load);
    };
  }, []);

  const updateModel = (id: string, p: Partial<ModelConfig>) =>
    setS((prev) => ({ ...prev, models: prev.models.map((m) => (m.id === id ? { ...m, ...p } : m)) }));

  const addModel = () => {
    const base =
      preset === 'blank'
        ? { name: '自定义模型', baseUrl: 'https://', model: '', supportsTools: true }
        : PRESETS[Number(preset)]!;
    const m: ModelConfig = { ...base, id: newId(), apiKey: '' };
    setS((prev) => ({ ...prev, models: [...prev.models, m], activeModelId: prev.activeModelId ?? m.id }));
  };

  const removeModel = (id: string) =>
    setS((prev) => {
      const models = prev.models.filter((m) => m.id !== id);
      const activeModelId = prev.activeModelId === id ? (models[0]?.id ?? null) : prev.activeModelId;
      return { ...prev, models, activeModelId };
    });

  const addSite = (input: string) => {
    const site = normalizeSite(input);
    if (!site) return setError(`「${input}」不是有效的网址或域名`);
    setError(null);
    setSiteInput('');
    if (!s.toolbarDisabledSites.includes(site)) patch({ toolbarDisabledSites: [...s.toolbarDisabledSites, site].sort() });
  };

  const addCurrentSite = async () => {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url || !/^https?:/.test(tab.url)) return setError('当前标签页不是普通网页');
    addSite(tab.url);
  };

  const save = () => {
    const trimmed: Settings = {
      ...s,
      models: s.models.map((m) => ({ ...m, baseUrl: m.baseUrl.trim(), model: m.model.trim(), apiKey: m.apiKey.trim() })),
    };
    const err = validate(trimmed);
    if (err) return setError(err);
    onSave(trimmed);
  };

  const zoom = clampZoom(s.uiZoom);
  const sites = s.toolbarDisabledSites;

  return (
    <div className="app settings-page">
      <header className="header">
        <button className="tool-button" title="返回" onClick={leave}>
          <ArrowLeftIcon />
        </button>
        <span className="title">设置</span>
      </header>

      <div className="settings">
        <section className="settings-group">
          <h3 className="settings-group-title">模型</h3>
          <p className="hint">
            填写任意 OpenAI 兼容接口。请求地址为 Base URL + /chat/completions。API Key 只保存在本机浏览器里。
          </p>
          {!s.models.length && (
            <p className="notice">还没有模型：在下面选一个服务商，点“添加模型”，填好 API Key 后保存。</p>
          )}
          {s.models.map((m) => (
            <div key={m.id} className={`model-card ${s.activeModelId === m.id ? 'active' : ''}`}>
              <label>
                名称
                <input value={m.name} onChange={(e) => updateModel(m.id, { name: e.target.value })} />
              </label>
              <label>
                Base URL
                <input value={m.baseUrl} onChange={(e) => updateModel(m.id, { baseUrl: e.target.value })} />
              </label>
              <label>
                API Key
                <input
                  type="password"
                  value={m.apiKey}
                  placeholder="本地 Ollama 可留空"
                  onChange={(e) => updateModel(m.id, { apiKey: e.target.value })}
                />
              </label>
              <label>
                模型 ID
                <input value={m.model} onChange={(e) => updateModel(m.id, { model: e.target.value })} />
              </label>
              <label className="inline">
                <input
                  type="checkbox"
                  checked={m.supportsTools}
                  onChange={(e) => updateModel(m.id, { supportsTools: e.target.checked })}
                />
                支持工具调用（搜索 / 读取 / 操作网页）
              </label>
              <label className="inline">
                <input
                  type="checkbox"
                  checked={!!m.supportsVision}
                  onChange={(e) => updateModel(m.id, { supportsVision: e.target.checked })}
                />
                支持图片输入（开启后可以截图给模型看）
              </label>
              <label>
                思考参数格式
                <select
                  value={m.thinkingFormat ?? 'auto'}
                  onChange={(e) => updateModel(m.id, { thinkingFormat: e.target.value as ThinkingFormat | 'auto' })}
                >
                  <option value="auto">自动识别（当前：{FORMAT_LABELS[detectFormat(m)]}）</option>
                  {(Object.keys(FORMAT_LABELS) as ThinkingFormat[]).map((f) => (
                    <option key={f} value={f}>{FORMAT_LABELS[f]}</option>
                  ))}
                </select>
              </label>
              <div className="row">
                <button disabled={s.activeModelId === m.id} onClick={() => patch({ activeModelId: m.id })}>
                  {s.activeModelId === m.id ? '当前使用' : '设为当前'}
                </button>
                <button className="danger" onClick={() => removeModel(m.id)}>删除</button>
              </div>
              <BalanceCheck model={m} />
            </div>
          ))}
          <div className="row">
            <select value={preset} onChange={(e) => setPreset(e.target.value)}>
              {PRESETS.map((p, i) => (
                <option key={p.name} value={String(i)}>{p.name}</option>
              ))}
              <option value="blank">空白（自定义）</option>
            </select>
            <button onClick={addModel}>添加模型</button>
          </div>
          <p className="hint">
            用本地 Ollama 时，需要先设置环境变量 OLLAMA_ORIGINS=chrome-extension://* 并重启 Ollama，否则请求会返回 403。
          </p>
        </section>

        <Group title="通用">
          <Row icon={<SunIcon />} label="界面主题">
            <InlineSelect label="界面主题" value={s.theme} options={THEMES} onChange={(v) => patch({ theme: v })} />
          </Row>
          <Row icon={<ZoomIcon />} label="界面缩放">
            <span className="stepper">
              <button
                className="tool-button"
                title="缩小"
                disabled={zoom <= MIN_ZOOM}
                onClick={() => patch({ uiZoom: clampZoom(zoom - ZOOM_STEP) })}
              >
                <MinusIcon size={16} />
              </button>
              <span className="stepper-value" title="点击恢复 100%" onClick={() => patch({ uiZoom: 1 })}>
                {Math.round(zoom * 100)}%
              </span>
              <button
                className="tool-button"
                title="放大"
                disabled={zoom >= MAX_ZOOM}
                onClick={() => patch({ uiZoom: clampZoom(zoom + ZOOM_STEP) })}
              >
                <PlusIcon size={16} />
              </button>
            </span>
          </Row>
        </Group>

        <Group title="搜索与审批">
          <Row icon={<SearchIcon />} label="搜索引擎">
            <InlineSelect
              label="搜索引擎"
              value={s.searchEngine}
              options={SEARCH_ENGINES}
              onChange={(v) => patch({ searchEngine: v })}
            />
          </Row>
          <Row
            icon={<ShieldCheckIcon />}
            label="审批"
            desc="“操作网页需审批”：点击、输入、按键前要你确认，搜索和读取自动执行。操作网页时浏览器顶部会显示“已开始调试此浏览器”，任务结束后自动消失。"
          >
            <InlineSelect
              label="审批"
              value={s.approvalMode}
              options={APPROVAL_OPTIONS}
              onChange={(v) => patch({ approvalMode: v })}
            />
          </Row>
        </Group>

        <Group title="快捷操作">
          <Row icon={<KeyboardIcon />} label="唤起侧边栏" desc="快捷键在浏览器的扩展快捷键页面里设置">
            <button
              className="pill"
              title="打开浏览器的扩展快捷键设置"
              onClick={() => void browser.tabs.create({ url: SHORTCUTS_URL })}
            >
              {shortcut || '未设置'}
            </button>
          </Row>
          <Row icon={<MessageIcon />} label="显示划词工具栏" desc="在网页上选中文字时显示“翻译 / 解释 / 问问 AI”">
            <Switch
              label="显示划词工具栏"
              checked={s.selectionToolbar}
              onChange={(v) => patch({ selectionToolbar: v })}
            />
          </Row>
          <Row
            icon={<GlobeIcon />}
            label="禁用工具栏的网站"
            desc={sites.length ? `${sites.length} 个网站` : '在这些网站上不显示划词工具栏'}
            onClick={() => setSitesOpen(!sitesOpen)}
          >
            {sitesOpen ? <ChevronDownIcon size={16} /> : <ChevronRightIcon size={16} />}
          </Row>
          {sitesOpen && (
            <div className="sites-panel">
              {sites.map((site) => (
                <div key={site} className="site-item">
                  <span>{site}</span>
                  <button
                    className="tool-button"
                    title="移除"
                    onClick={() => patch({ toolbarDisabledSites: sites.filter((x) => x !== site) })}
                  >
                    <CloseIcon size={14} />
                  </button>
                </div>
              ))}
              <div className="site-add">
                <input
                  value={siteInput}
                  placeholder="输入网址或域名，例如 github.com"
                  onChange={(e) => setSiteInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && siteInput.trim()) addSite(siteInput);
                  }}
                />
                <button disabled={!siteInput.trim()} onClick={() => addSite(siteInput)}>添加</button>
              </div>
              <button className="link-button" onClick={() => void addCurrentSite()}>添加当前网站</button>
              <p className="hint">包含子域名：添加 example.com 后，www.example.com、docs.example.com 也不显示。</p>
            </div>
          )}
          <p className="hint settings-card-hint">装好或更新扩展之前就打开的网页需要刷新一次，工具栏设置才会生效。</p>
        </Group>

        <Group title="关于">
          <Row icon={<InfoIcon />} label="版本">
            <span className="settings-value">{browser.runtime.getManifest().version}</span>
          </Row>
        </Group>
      </div>

      <footer className="settings-footer">
        {error && <div className="error">{error}</div>}
        {confirmLeave ? (
          <div className="approval">
            <div>有未保存的修改。</div>
            <div className="approval-buttons">
              <button className="primary" onClick={save}>保存</button>
              <button className="danger" onClick={onCancel}>放弃修改</button>
              <button onClick={() => setConfirmLeave(false)}>继续编辑</button>
            </div>
          </div>
        ) : (
          <div className="row">
            <button className="primary" onClick={save}>保存</button>
            <button onClick={leave}>取消</button>
            {dirty && <span className="hint">有未保存的修改</span>}
          </div>
        )}
      </footer>
    </div>
  );
}
