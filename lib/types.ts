import type { ThinkingFormat } from './thinking';

/** 一个可用的模型配置（OpenAI 兼容接口） */
export interface ModelConfig {
  id: string;
  /** 显示名称 */
  name: string;
  /** 例如 https://api.deepseek.com/v1，请求会发到 {baseUrl}/chat/completions */
  baseUrl: string;
  apiKey: string;
  /** 模型 ID，例如 deepseek-chat */
  model: string;
  /** 模型是否支持 function calling；不支持时只能纯聊天 */
  supportsTools: boolean;
  /** 模型是否支持图片输入；支持时才提供 screenshot 工具 */
  supportsVision?: boolean;
  /** 思考参数格式；'auto' 或不填时按 Base URL 自动识别（见 lib/thinking.ts） */
  thinkingFormat?: ThinkingFormat | 'auto';
  /** 思考强度档位，例如 'off' / 'low' / 'high'；不填表示"默认"，不传参数 */
  thinkingLevel?: string;
}

export type SearchEngine = 'bing' | 'duckduckgo' | 'google' | 'baidu';

/**
 * all：每个工具都要确认；actions：只有点击 / 输入 / 按键这类会改变网页的操作要确认；none：都不确认
 */
export type ApprovalMode = 'all' | 'actions' | 'none';

export interface Settings {
  models: ModelConfig[];
  activeModelId: string | null;
  searchEngine: SearchEngine;
  approvalMode: ApprovalMode;
  /** 在网页上选中文字时显示浮动工具栏 */
  selectionToolbar: boolean;
  /** 不显示划词工具栏的网站（主机名，包含子域名） */
  toolbarDisabledSites: string[];
  /** 侧边栏界面缩放，1 = 100% */
  uiZoom: number;
  theme: Theme;
}

export type Theme = 'system' | 'light' | 'dark';

/** 从网页选中、带进对话的一段文字 */
export interface Quote {
  text: string;
  title: string;
  url: string;
}

/** 在输入框里用 @ 选中的标签页 */
export interface MentionedTab {
  tabId: number;
  title: string;
  url: string;
  favIconUrl?: string;
}

export type FileKind = 'pdf' | 'docx' | 'pptx' | 'xlsx' | 'text';

/** 附加的文件（界面显示用，不含正文） */
export interface AttachedFileInfo {
  id: string;
  name: string;
  size: number;
  kind: FileKind;
  /** PDF / PPT 的页数，Excel 的工作表数 */
  pages?: number;
  /** 提取出的字数 */
  chars: number;
  /** 例如"没有可提取的文字，可能是扫描件" */
  note?: string;
}

/** 浮动工具栏上的按钮 */
export type SelectionAction = 'ask' | 'translate' | 'explain';

/** 内容脚本 → 后台：用户点了工具栏按钮 */
export interface SelectionMessage extends Quote {
  type: 'selection-action';
  action: SelectionAction;
}

/** 后台 → 侧边栏：通过 storage.session 转交的待处理引用 */
export interface PendingQuote extends Quote {
  action: SelectionAction;
  windowId: number;
  ts: number;
}

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export type ContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

/** OpenAI chat/completions 的消息格式 */
export type ChatMessage =
  | { role: 'system'; content: string }
  | {
      role: 'user';
      content: string | ContentPart[];
      /** 以下字段只用于界面显示，发给模型前会去掉 */
      quote?: Quote;
      /** 用 @ 附上的标签页 */
      tabs?: MentionedTab[];
      /** 附加的文件（正文已拼进 content） */
      files?: AttachedFileInfo[];
      /** 用户实际输入的问题（content 里还拼上了引用和标签页内容） */
      display?: string;
    }
  | {
      role: 'assistant';
      content: string | null;
      /** DeepSeek / Kimi 等思考模型返回的思考过程，工具调用时需要原样传回 */
      reasoning_content?: string;
      tool_calls?: ToolCall[];
    }
  | { role: 'tool'; tool_call_id: string; content: string };

export type ToolStatus = 'pending' | 'running' | 'done' | 'error' | 'denied' | 'interrupted';

/** 工具执行结果：文本交给模型；image 是截图的 data URL */
export interface ToolOutput {
  text: string;
  image?: string;
}
