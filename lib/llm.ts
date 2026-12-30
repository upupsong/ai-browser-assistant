import { thinkingParams } from './thinking';
import type { ChatMessage, ModelConfig, ToolCall } from './types';

export interface StreamProgress {
  content: string;
  reasoning: string;
}

export interface ChatResult extends StreamProgress {
  toolCalls: ToolCall[];
}

/**
 * 调用 OpenAI 兼容的 /chat/completions 接口（stream: true），
 * 边接收 SSE 边通过 onProgress 回调累计的文本，结束后返回完整结果。
 */
export async function streamChat(
  model: ModelConfig,
  messages: ChatMessage[],
  tools: object[] | undefined,
  signal: AbortSignal,
  onProgress: (p: StreamProgress) => void,
): Promise<ChatResult> {
  const url = `${model.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (model.apiKey) headers.Authorization = `Bearer ${model.apiKey}`;

  // 去掉只给界面用的字段，部分服务商遇到不认识的字段会报 400
  const apiMessages = messages.map((m) => {
    if (m.role !== 'user') return m;
    const { quote, display, tabs, files, ...rest } = m;
    return rest;
  });
  const body: Record<string, unknown> = {
    model: model.model,
    messages: apiMessages,
    stream: true,
    ...thinkingParams(model),
  };
  if (tools?.length) body.tools = tools;

  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal });
  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => '');
    throw new Error(`模型接口返回 HTTP ${res.status}：${text.slice(0, 500)}`);
  }

  let content = '';
  let reasoning = '';
  // 工具调用是分片到达的：按 index 累加 id / name / arguments
  const calls: { id: string; name: string; args: string }[] = [];

  const handleData = (data: string) => {
    if (data === '[DONE]') return;
    let json: any;
    try {
      json = JSON.parse(data);
    } catch {
      return; // 忽略无法解析的行（部分服务商会发心跳注释）
    }
    if (json.error) throw new Error(`模型接口报错：${json.error.message ?? JSON.stringify(json.error)}`);
    const delta = json.choices?.[0]?.delta;
    if (!delta) return;
    if (typeof delta.content === 'string') content += delta.content;
    if (typeof delta.reasoning_content === 'string') reasoning += delta.reasoning_content;
    else if (typeof delta.reasoning === 'string') reasoning += delta.reasoning; // OpenRouter / Ollama 的字段名
    if (Array.isArray(delta.tool_calls)) {
      delta.tool_calls.forEach((tc: any, i: number) => {
        const idx = typeof tc.index === 'number' ? tc.index : i;
        const c = (calls[idx] ??= { id: '', name: '', args: '' });
        if (tc.id) c.id = tc.id;
        if (tc.function?.name) c.name += tc.function.name;
        if (tc.function?.arguments) c.args += tc.function.arguments;
      });
    }
    onProgress({ content, reasoning });
  };

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    let nl: number;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line.startsWith('data:')) handleData(line.slice(5).trim());
    }
  }
  const last = buf.trim();
  if (last.startsWith('data:')) handleData(last.slice(5).trim());

  const toolCalls: ToolCall[] = calls
    .filter((c) => c && c.name)
    .map((c, i) => ({
      id: c.id || `call_${Date.now()}_${i}`,
      type: 'function',
      function: { name: c.name, arguments: c.args || '{}' },
    }));

  return { content, reasoning, toolCalls };
}
