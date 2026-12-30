/**
 * 查询 API 余额。只有部分服务商提供用 API Key 查余额的接口（2026 年的官方文档）：
 *   DeepSeek   GET /user/balance                https://api-docs.deepseek.com/api/get-user-balance
 *   Kimi       GET /v1/users/me/balance         https://platform.kimi.ai/docs/api/balance
 *   OpenRouter GET /api/v1/credits（账户余额，普通 Key 可能返回 403）
 *              GET /api/v1/key（当前 Key 的用量和额度上限）
 *              https://openrouter.ai/docs/api_reference/limits
 * 通义千问（百炼）没有用 API Key 查余额的接口；本地 Ollama 不需要。
 */
import type { ModelConfig } from './types';

export type BalanceProvider = 'deepseek' | 'moonshot' | 'openrouter';

export function balanceProvider(model: Pick<ModelConfig, 'baseUrl'>): BalanceProvider | null {
  let host = '';
  try {
    host = new URL(model.baseUrl.trim()).hostname;
  } catch {
    return null;
  }
  if (host === 'api.deepseek.com') return 'deepseek';
  if (host === 'api.moonshot.cn' || host === 'api.moonshot.ai') return 'moonshot';
  if (host === 'openrouter.ai') return 'openrouter';
  return null;
}

export interface Balance {
  /** 显示的文字，例如"¥12.34（含赠送 ¥2.00）" */
  text: string;
  /** 余额不足，无法调用 */
  low: boolean;
}

const money = (v: unknown, symbol: string) => `${symbol}${Number(v).toFixed(2)}`;

async function getJson(url: string, apiKey: string, signal?: AbortSignal): Promise<{ status: number; body: any }> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${apiKey}` }, signal });
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
}

function fail(status: number, body: any): never {
  if (status === 401) throw new Error('API Key 无效');
  const msg = body?.error?.message ?? body?.message ?? '';
  throw new Error(`查询失败（HTTP ${status}${msg ? `：${String(msg).slice(0, 100)}` : ''}）`);
}

export async function fetchBalance(model: Pick<ModelConfig, 'baseUrl' | 'apiKey'>, signal?: AbortSignal): Promise<Balance> {
  const provider = balanceProvider(model);
  if (!provider) throw new Error('这个服务商不支持查询余额');
  if (!model.apiKey.trim()) throw new Error('先填写 API Key');
  const origin = new URL(model.baseUrl.trim()).origin;
  const key = model.apiKey.trim();

  if (provider === 'deepseek') {
    const { status, body } = await getJson(`${origin}/user/balance`, key, signal);
    if (status !== 200 || !Array.isArray(body?.balance_infos)) fail(status, body);
    const parts = body.balance_infos.map((b: any) => {
      const sym = b.currency === 'USD' ? '$' : '¥';
      const granted = Number(b.granted_balance);
      return `${money(b.total_balance, sym)}${granted > 0 ? `（含赠送 ${money(granted, sym)}）` : ''}`;
    });
    return { text: parts.join('，') || '¥0.00', low: body.is_available === false };
  }

  if (provider === 'moonshot') {
    const { status, body } = await getJson(`${origin}/v1/users/me/balance`, key, signal);
    const d = body?.data;
    if (status !== 200 || typeof d?.available_balance !== 'number') fail(status, body);
    // 国内站（moonshot.cn）以人民币计费；国际站（moonshot.ai）文档写明单位是美元
    const sym = new URL(origin).hostname.endsWith('.cn') ? '¥' : '$';
    const voucher = Number(d.voucher_balance);
    return {
      text: `${money(d.available_balance, sym)}${voucher > 0 ? `（含代金券 ${money(voucher, sym)}）` : ''}`,
      low: d.available_balance <= 0,
    };
  }

  // OpenRouter：优先查账户余额；普通 Key 没权限时退回查当前 Key 的额度
  const credits = await getJson(`${origin}/api/v1/credits`, key, signal);
  if (credits.status === 200 && typeof credits.body?.data?.total_credits === 'number') {
    const remaining = credits.body.data.total_credits - credits.body.data.total_usage;
    return { text: `账户余额 ${money(remaining, '$')}`, low: remaining <= 0 };
  }
  if (credits.status === 401) fail(401, credits.body);
  const { status, body } = await getJson(`${origin}/api/v1/key`, key, signal);
  const d = body?.data;
  if (status !== 200 || !d) fail(status, body);
  if (typeof d.limit_remaining === 'number') {
    return { text: `本 Key 剩余额度 ${money(d.limit_remaining, '$')}，已用 ${money(d.usage, '$')}`, low: d.limit_remaining <= 0 };
  }
  return { text: `本 Key 已用 ${money(d.usage, '$')}（查看账户余额需要管理员 Key）`, low: false };
}
