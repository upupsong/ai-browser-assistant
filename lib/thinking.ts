/**
 * 思考强度。各家服务商控制"思考"的参数写法不同，这里把统一的档位换算成各家的请求参数。
 *
 * 依据（2026 年的官方文档）：
 *   DeepSeek   thinking.type enabled/disabled + reasoning_effort low/high/max
 *              https://api-docs.deepseek.com/guides/thinking_mode/
 *   Kimi K3    reasoning_effort low/high/max，始终思考，不支持 thinking 参数
 *   Kimi K2.x  thinking.type enabled/disabled，不支持 reasoning_effort
 *              https://platform.kimi.ai/docs/api/models-overview
 *   通义千问   enable_thinking + thinking_budget（思考过程最多多少 token）
 *              https://help.aliyun.com/zh/model-studio/deep-thinking
 *   OpenRouter reasoning.effort none~max / reasoning.enabled
 *              https://openrouter.ai/docs/guides/best-practices/reasoning-tokens
 *   OpenAI / Ollama  reasoning_effort none/low/medium/high
 */
import type { ModelConfig } from './types';

export type ThinkingFormat = 'openai' | 'deepseek' | 'kimi-k3' | 'thinking-toggle' | 'qwen' | 'openrouter' | 'none';

export interface ThinkingLevel {
  key: string;
  label: string;
  /** 合并进请求体的参数 */
  params: Record<string, unknown>;
}

/** "默认"：不传任何参数，用模型自己的默认行为 */
export const DEFAULT_LEVEL = 'default';

export const FORMAT_LABELS: Record<ThinkingFormat, string> = {
  openai: 'OpenAI / Ollama（reasoning_effort）',
  deepseek: 'DeepSeek（thinking + reasoning_effort）',
  'kimi-k3': 'Kimi K3 系列（reasoning_effort）',
  'thinking-toggle': 'Kimi K2.x（thinking 开关）',
  qwen: '通义千问（enable_thinking + thinking_budget）',
  openrouter: 'OpenRouter（reasoning.effort）',
  none: '不支持调节',
};

const qwen = (budget?: number) => ({ enable_thinking: true, ...(budget ? { thinking_budget: budget } : {}) });

const LEVELS: Record<ThinkingFormat, ThinkingLevel[]> = {
  openai: [
    { key: 'off', label: '关闭', params: { reasoning_effort: 'none' } },
    { key: 'low', label: '低', params: { reasoning_effort: 'low' } },
    { key: 'medium', label: '中', params: { reasoning_effort: 'medium' } },
    { key: 'high', label: '高', params: { reasoning_effort: 'high' } },
  ],
  deepseek: [
    { key: 'off', label: '关闭', params: { thinking: { type: 'disabled' } } },
    { key: 'low', label: '低', params: { thinking: { type: 'enabled' }, reasoning_effort: 'low' } },
    { key: 'high', label: '高', params: { thinking: { type: 'enabled' }, reasoning_effort: 'high' } },
    { key: 'max', label: '最高', params: { thinking: { type: 'enabled' }, reasoning_effort: 'max' } },
  ],
  'kimi-k3': [
    { key: 'low', label: '低', params: { reasoning_effort: 'low' } },
    { key: 'high', label: '高', params: { reasoning_effort: 'high' } },
    { key: 'max', label: '最高', params: { reasoning_effort: 'max' } },
  ],
  'thinking-toggle': [
    { key: 'off', label: '关闭', params: { thinking: { type: 'disabled' } } },
    { key: 'on', label: '开启', params: { thinking: { type: 'enabled' } } },
  ],
  qwen: [
    { key: 'off', label: '关闭', params: { enable_thinking: false } },
    { key: 'low', label: '低', params: qwen(1024) },
    { key: 'medium', label: '中', params: qwen(4096) },
    { key: 'high', label: '高', params: qwen(16384) },
    { key: 'max', label: '不限', params: qwen() },
  ],
  openrouter: [
    { key: 'off', label: '关闭', params: { reasoning: { enabled: false } } },
    { key: 'low', label: '低', params: { reasoning: { effort: 'low' } } },
    { key: 'medium', label: '中', params: { reasoning: { effort: 'medium' } } },
    { key: 'high', label: '高', params: { reasoning: { effort: 'high' } } },
    { key: 'max', label: '最高', params: { reasoning: { effort: 'max' } } },
  ],
  none: [],
};

/** 按 Base URL 和模型 ID 猜服务商 */
export function detectFormat(model: Pick<ModelConfig, 'baseUrl' | 'model'>): ThinkingFormat {
  const url = model.baseUrl.toLowerCase();
  const id = model.model.toLowerCase();
  const kimi = () => (/k3/.test(id) ? 'kimi-k3' : 'thinking-toggle');
  if (url.includes('deepseek.com')) return 'deepseek';
  if (url.includes('moonshot') || url.includes('kimi.ai')) return kimi();
  if (url.includes('dashscope') || url.includes('aliyuncs.com')) return id.startsWith('kimi') ? kimi() : 'qwen';
  if (url.includes('openrouter.ai')) return 'openrouter';
  // OpenAI 官方、Ollama 和其他兼容接口都按 OpenAI 的 reasoning_effort 处理
  return 'openai';
}

export function resolveFormat(model: ModelConfig): ThinkingFormat {
  const f = model.thinkingFormat;
  return f && f !== 'auto' ? f : detectFormat(model);
}

export function thinkingLevels(model: ModelConfig): ThinkingLevel[] {
  return LEVELS[resolveFormat(model)];
}

/** 当前选中的档位；不存在（比如换了参数格式）时退回"默认" */
export function currentLevel(model: ModelConfig): ThinkingLevel | null {
  return thinkingLevels(model).find((l) => l.key === model.thinkingLevel) ?? null;
}

/** 要合并进请求体的参数 */
export function thinkingParams(model: ModelConfig): Record<string, unknown> {
  return currentLevel(model)?.params ?? {};
}
