import type { ModelConfig, Settings } from './types';

const KEY = 'settings';

export const DEFAULT_SETTINGS: Settings = {
  models: [],
  activeModelId: null,
  searchEngine: 'bing',
  approvalMode: 'actions',
  selectionToolbar: true,
  toolbarDisabledSites: [],
  uiZoom: 1,
  theme: 'system',
};

/** 常见服务商预设。模型 ID 会随服务商更新，以各家文档为准。 */
export const PRESETS: Omit<ModelConfig, 'id' | 'apiKey'>[] = [
  { name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-flash', supportsTools: true },
  { name: 'Kimi (Moonshot)', baseUrl: 'https://api.moonshot.cn/v1', model: 'kimi-k3', supportsTools: true },
  { name: '通义千问', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus', supportsTools: true },
  { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'deepseek/deepseek-chat', supportsTools: true },
  { name: 'Ollama 本地', baseUrl: 'http://127.0.0.1:11434/v1', model: 'gemma-4-abliterated:26b-16k', supportsTools: true },
];

export async function loadSettings(): Promise<Settings> {
  const r = await browser.storage.local.get(KEY);
  const stored = (r[KEY] as (Partial<Settings> & { requireApproval?: boolean }) | undefined) ?? {};
  // 兼容旧版本的 requireApproval 开关
  const { requireApproval, ...rest } = stored;
  const s: Settings = { ...DEFAULT_SETTINGS, ...rest };
  if (!stored.approvalMode && requireApproval) s.approvalMode = 'all';
  return s;
}

export async function saveSettings(s: Settings): Promise<void> {
  await browser.storage.local.set({ [KEY]: s });
}

export function newId(): string {
  return crypto.randomUUID();
}
