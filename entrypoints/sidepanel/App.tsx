import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

import { runAgent } from '@/lib/agent';
import { detachAll } from '@/lib/debugger';
import {
  buildFileContext,
  defaultFileQuestion,
  FILE_ACCEPT,
  fileInfo,
  MAX_FILES,
  readAttachedFile,
  type AttachedFile,
} from '@/lib/files';
import { listConversations, loadConversation, makeTitle, saveConversation } from '@/lib/history';
import {
  buildContent,
  defaultImageQuestion,
  imagesOf,
  imageToDataUrl,
  MAX_IMAGES,
  replaceText,
} from '@/lib/images';
import type { StreamProgress } from '@/lib/llm';
import {
  buildTabContext,
  defaultTabQuestion,
  filterTabs,
  findMention,
  listCandidateTabs,
  MAX_MENTIONED_TABS,
} from '@/lib/mentions';
import { ACTION_QUESTIONS, buildPrompt, DEFAULT_QUESTION, takePendingQuote } from '@/lib/quote';
import { loadSettings, newId, saveSettings } from '@/lib/settings';
import { describeToolCall } from '@/lib/tools';
import type {
  ApprovalMode,
  ChatMessage,
  MentionedTab,
  PendingQuote,
  Quote,
  Settings,
  ToolCall,
  ToolStatus,
} from '@/lib/types';
import { applyZoom } from '@/lib/zoom';
import { applyTheme } from '@/lib/theme';
import HistoryView from './History';
import FileChip from './FileChip';
import {
  AtIcon,
  ChevronDownIcon,
  HistoryIcon,
  NewChatIcon,
  PaperclipIcon,
  SettingsIcon,
  ShieldCheckIcon,
} from './icons';
import ModelPicker from './ModelPicker';
import SettingsView, { APPROVAL_OPTIONS } from './Settings';
import { TabChip, TabPicker } from './TabMention';

const STATUS_TEXT: Record<ToolStatus, string> = {
  pending: '等待',
  running: '执行中…',
  done: '完成',
  error: '失败',
  denied: '已拒绝',
  interrupted: '已中断',
};

function Markdown({ text }: { text: string }) {
  return (
    <div className="md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{ a: ({ node, ...props }) => <a {...props} target="_blank" rel="noreferrer" /> }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

function ToolCallRow({ call, status, result }: { call: ToolCall; status?: ToolStatus; result?: string }) {
  return (
    <details className={`tool tool-${status ?? 'pending'}`}>
      <summary>
        <span className="tool-label">工具调用</span> {describeToolCall(call)}
        <span className="tool-status">{STATUS_TEXT[status ?? 'pending']}</span>
      </summary>
      <pre>{result ? result.slice(0, 3000) : call.function.arguments}</pre>
    </details>
  );
}

const toQuote = (p: PendingQuote): Quote => ({ text: p.text, title: p.title, url: p.url });

export default function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [view, setView] = useState<'chat' | 'settings' | 'history'>('chat');
  const [convId, setConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState<StreamProgress | null>(null);
  const [toolStatus, setToolStatus] = useState<Record<string, ToolStatus>>({});
  const [pendingCall, setPendingCall] = useState<ToolCall | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState('');
  /** 输入框上方的引用卡片（来自网页上的"问问 AI"） */
  const [quote, setQuote] = useState<Quote | null>(null);
  /** 网页浮动工具栏刚转交过来、还没处理的引用 */
  const [incoming, setIncoming] = useState<PendingQuote | null>(null);
  /** 用 @ 附上、等待随下一条消息发送的标签页 */
  const [tabs, setTabs] = useState<MentionedTab[]>([]);
  /** 光标前正在输入的 "@关键词"；null 表示标签页列表没打开 */
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null);
  const [candidates, setCandidates] = useState<(MentionedTab & { active: boolean })[]>([]);
  const [pickIndex, setPickIndex] = useState(0);
  /** 运行中、模型还没开始输出时显示的状态文字 */
  const [phase, setPhase] = useState<string | null>(null);
  /** 粘贴 / 拖入 / 选择的图片（data URL），随下一条消息发送 */
  const [images, setImages] = useState<string[]>([]);
  const [imagesLoading, setImagesLoading] = useState(false);
  /** 附加的文档（已提取出文字），随下一条消息发送 */
  const [files, setFiles] = useState<AttachedFile[]>([]);
  /** 正在解析的文件数 */
  const [filesLoading, setFilesLoading] = useState(0);
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const abortRef = useRef<AbortController | null>(null);
  const approveRef = useRef<((ok: boolean) => void) | null>(null);
  const draftRef = useRef<StreamProgress | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  /** 是否跟随新内容滚到底部 */
  const stickRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  /** 用户往上翻了，显示"回到底部"按钮 */
  const [showJump, setShowJump] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const createdAtRef = useRef(0);
  /** 刚从存储读出来的内容，没有改动就不重复保存（否则打开旧对话会刷新它的更新时间） */
  const loadedRef = useRef<{ messages: ChatMessage[]; toolStatus: Record<string, ToolStatus> } | null>(null);
  /** 每次运行的编号；停止或切换对话后，旧运行迟到的回调会被丢弃 */
  const runIdRef = useRef(0);

  const model = settings?.models.find((m) => m.id === settings.activeModelId) ?? settings?.models[0];

  const showConversation = async (id: string) => {
    const c = await loadConversation(id);
    if (!c) return;
    loadedRef.current = { messages: c.messages, toolStatus: c.toolStatus };
    createdAtRef.current = c.createdAt;
    setConvId(c.id);
    setMessages(c.messages);
    setToolStatus(c.toolStatus);
    setError(null);
    stickRef.current = true; // 打开对话时显示最新的内容
    setShowJump(false);
  };

  useEffect(() => {
    let windowId: number | undefined;
    const take = async () => {
      if (windowId === undefined) return;
      const q = await takePendingQuote(windowId);
      if (q) setIncoming(q);
    };
    // 侧边栏已经打开时，后台写入新的引用会触发这里
    const onStorage = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area === 'session' && changes.pendingQuote?.newValue) void take();
    };
    browser.storage.onChanged.addListener(onStorage);

    (async () => {
      const s = await loadSettings();
      setSettings(s);
      if (!s.models.length) setView('settings');
      else {
        // 打开侧边栏时接着显示最近一次对话
        const [latest] = await listConversations();
        if (latest) await showConversation(latest.id);
      }
      // 侧边栏是被"问问 AI"打开的：取走后台转交的引用
      windowId = (await browser.windows.getCurrent()).id;
      await take();
    })();

    // 关闭侧边栏时断开调试会话
    const onHide = () => void detachAll();
    window.addEventListener('pagehide', onHide);
    return () => {
      browser.storage.onChanged.removeListener(onStorage);
      window.removeEventListener('pagehide', onHide);
    };
  }, []);

  // 应用已保存的界面缩放和主题（设置页里调整时由设置页实时预览）
  useEffect(() => {
    if (settings) applyZoom(settings.uiZoom);
  }, [settings?.uiZoom]);
  useEffect(() => {
    if (settings) applyTheme(settings.theme);
  }, [settings?.theme]);

  // 对话有变化就保存（新消息和工具状态变化频率不高，不需要防抖）
  useEffect(() => {
    if (!convId || !messages.length) return;
    const loaded = loadedRef.current;
    if (loaded && loaded.messages === messages && loaded.toolStatus === toolStatus) return;
    loadedRef.current = null;
    void saveConversation({
      id: convId,
      title: makeTitle(messages),
      createdAt: createdAtRef.current,
      updatedAt: Date.now(),
      messages,
      toolStatus,
    });
  }, [convId, messages, toolStatus]);

  // ---------- 自动滚动：贴底时跟随新内容，用户往上翻后不再强制滚动 ----------

  // 在浏览器绘制之前滚动（useLayoutEffect），新内容出现时不会先闪一帧再跳到底部
  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [messages, draft, pendingCall, error, phase]);

  /** 离底部的距离（缩放后滚动位置可能有小数） */
  const gapToBottom = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight;

  const onMessagesScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const top = el.scrollTop;
    const gap = gapToBottom(el);
    const last = lastScrollTopRef.current;
    if (gap <= 3) stickRef.current = true;
    // 代码只会往下滚，所以往上移动一定是用户（滚轮、拖滚动条、键盘）
    else if (top < last - 1) stickRef.current = false;
    // 用户往下滚到接近底部：恢复跟随。内容一直在输出，拖到底的瞬间可能又多出几行，所以留一点余量
    else if (top > last && gap <= 48) stickRef.current = true;
    lastScrollTopRef.current = top;
    setShowJump(!stickRef.current);
  };

  /** 回到底部并恢复跟随（发送新消息、打开对话、点"↓"按钮时） */
  const scrollToBottom = (smooth = false) => {
    stickRef.current = true;
    setShowJump(false);
    const el = listRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  };

  // 处理网页浮动工具栏转交的引用。放在 effect 里，保证用的是最新的对话内容（比如刚恢复的历史对话）
  useEffect(() => {
    if (!incoming || !settings) return;
    setIncoming(null);
    if (settings.models.length) setView('chat');
    const q = toQuote(incoming);
    if (incoming.action === 'ask' || running || !model) {
      // "问问 AI"：放进引用卡片，等用户输入问题；正在运行时翻译 / 解释也先放着
      setQuote(q);
      if (incoming.action !== 'ask') setInput(ACTION_QUESTIONS[incoming.action]);
      setTimeout(() => inputRef.current?.focus(), 0);
    } else {
      void send(ACTION_QUESTIONS[incoming.action], q);
    }
  }, [incoming, settings]);

  const resolveApproval = (ok: boolean) => {
    approveRef.current?.(ok);
    approveRef.current = null;
    setPendingCall(null);
  };

  const markStaleInterrupted = () =>
    setToolStatus((prev) => {
      const stale = Object.entries(prev).filter(([, v]) => v === 'pending' || v === 'running');
      if (!stale.length) return prev;
      return { ...prev, ...Object.fromEntries(stale.map(([k]) => [k, 'interrupted' as const])) };
    });

  /** 立即结束当前运行；还在执行的工具和网络请求迟到的回调都会被丢弃 */
  const stop = () => {
    if (!running) return;
    runIdRef.current++;
    abortRef.current?.abort();
    abortRef.current = null;
    resolveApproval(false);
    // 保留已经输出的半截回答
    const partial = draftRef.current;
    if (partial?.content) setMessages((prev) => [...prev, { role: 'assistant', content: partial.content }]);
    draftRef.current = null;
    setDraft(null);
    setPhase(null);
    markStaleInterrupted();
    setRunning(false);
    setError('已停止');
  };

  const newChat = () => {
    stop();
    loadedRef.current = null;
    stickRef.current = true;
    setShowJump(false);
    setConvId(null);
    setMessages([]);
    setToolStatus({});
    setError(null);
  };

  /**
   * 发送消息。不传参数时用输入框、@ 标签页和引用卡片的内容；
   * 翻译 / 解释按钮会直接传入问题和引用（不带 @ 标签页）。
   */
  const send = async (questionArg?: string, quoteArg?: Quote) => {
    const q = quoteArg ?? quote;
    const attached = quoteArg ? [] : tabs;
    const pics = quoteArg ? [] : images;
    const docs = quoteArg ? [] : files;
    const question =
      (questionArg ?? input).trim() ||
      (q
        ? DEFAULT_QUESTION
        : attached.length
          ? defaultTabQuestion(attached.length)
          : docs.length
            ? defaultFileQuestion(docs.length)
            : pics.length
              ? defaultImageQuestion(pics.length)
              : '');
    if (!question || running || !model || !settings || imagesLoading || filesLoading) return;
    if (pics.length && !model.supportsVision) {
      setError(`「${model.name}」没有开启图片输入。请在设置里给支持看图的模型勾上"支持图片输入"，或切换到这样的模型。`);
      return;
    }
    if (!convId) {
      setConvId(newId());
      createdAtRef.current = Date.now();
    }
    const quoted = q ? buildPrompt(q, question) : question;
    // 文件正文放在问题前面；标签页正文要发送时才读取，读完再加到最前面
    const base = docs.length ? `${buildFileContext(docs)}\n\n${quoted}` : quoted;
    const userMsg: ChatMessage = {
      role: 'user',
      content: buildContent(base, pics),
      ...(q ? { quote: q } : {}),
      ...(attached.length ? { tabs: attached } : {}),
      ...(docs.length ? { files: docs.map(fileInfo) } : {}),
      // 带引用、标签页、文件或图片时，content 和界面显示的文字不同，用 display 记下用户实际输入的问题
      ...(q || attached.length || docs.length || pics.length ? { display: question } : {}),
    };
    setMessages([...messages, userMsg]);
    scrollToBottom(); // 发送新消息时回到底部，跟随这次回答
    if (questionArg === undefined) setInput('');
    if (!quoteArg) {
      setTabs([]);
      setImages([]);
      setFiles([]);
    }
    setQuote(null);
    setMention(null);
    setError(null);
    setRunning(true);
    const ac = new AbortController();
    abortRef.current = ac;
    const runId = ++runIdRef.current;
    const live = () => runIdRef.current === runId;
    try {
      let finalMsg = userMsg;
      if (attached.length) {
        // 先把消息显示出来，再读取标签页正文，读完替换成带正文的版本
        setPhase(`正在读取 ${attached.length} 个标签页…`);
        const context = await buildTabContext(attached);
        if (!live()) return;
        finalMsg = { ...userMsg, content: replaceText(userMsg.content, `${context}\n\n${base}`) };
        setMessages((prev) => prev.map((m) => (m === userMsg ? finalMsg : m)));
        setPhase(null);
      }
      await runAgent(
        model,
        settings,
        [...messages, finalMsg],
        {
          onMessage: (m) => live() && setMessages((prev) => [...prev, m]),
          onDraft: (d) => {
            if (!live()) return;
            draftRef.current = d;
            setDraft(d);
          },
          onToolStatus: (id, s) => live() && setToolStatus((prev) => ({ ...prev, [id]: s })),
          approve: (call) =>
            new Promise<boolean>((resolve) => {
              if (!live()) return resolve(false);
              approveRef.current = resolve;
              setPendingCall(call);
            }),
        },
        ac.signal,
      );
    } catch (e) {
      if (live()) setError((e as Error).message);
    } finally {
      // 被 stop() 结束的运行已经清理过了，这里只处理正常结束或出错
      if (live()) {
        markStaleInterrupted();
        draftRef.current = null;
        setDraft(null);
        setPhase(null);
        resolveApproval(false);
        abortRef.current = null;
        setRunning(false);
      }
    }
  };

  // ---------- 图片和文件 ----------

  const addImageFiles = async (list: File[]) => {
    if (!list.length) return;
    const room = MAX_IMAGES - images.length;
    if (room <= 0) return setError(`最多附 ${MAX_IMAGES} 张图片`);
    setImagesLoading(true);
    try {
      const results = await Promise.allSettled(list.slice(0, room).map(imageToDataUrl));
      const ok = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
      const failed = results.flatMap((r) => (r.status === 'rejected' ? [(r.reason as Error).message] : []));
      setImages((prev) => [...prev, ...ok].slice(0, MAX_IMAGES));
      if (failed.length) setError(`有 ${failed.length} 张图片没能添加：${failed[0]}`);
      else if (list.length > room) setError(`最多附 ${MAX_IMAGES} 张图片，多出的 ${list.length - room} 张没有添加`);
    } finally {
      setImagesLoading(false);
    }
  };

  const addDocFiles = async (list: File[]) => {
    if (!list.length) return;
    const room = MAX_FILES - files.length - filesLoading;
    if (room <= 0) return setError(`最多附 ${MAX_FILES} 个文件`);
    const todo = list.slice(0, room);
    setFilesLoading((n) => n + todo.length);
    // 并行解析，但按用户选择的顺序加入（不是按解析完成的先后）
    const results = await Promise.allSettled(todo.map(readAttachedFile));
    setFilesLoading((n) => n - todo.length);
    const ok = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    setFiles((prev) => [...prev, ...ok].slice(0, MAX_FILES));
    const failed = results.flatMap((r, i) =>
      r.status === 'rejected' ? [`${todo[i]!.name}：${(r.reason as Error).message}`] : [],
    );
    if (failed.length) setError(`有 ${failed.length} 个文件没能添加。${failed.join('；')}`);
    else if (list.length > room) setError(`最多附 ${MAX_FILES} 个文件，多出的 ${list.length - room} 个没有添加`);
  };

  /** 粘贴、拖入、📎 选择的文件：图片走图片流程，其余按文档解析 */
  const addAnyFiles = (list: File[]) => {
    const imgs = list.filter((f) => f.type.startsWith('image/'));
    const docs = list.filter((f) => !f.type.startsWith('image/'));
    void addImageFiles(imgs);
    void addDocFiles(docs);
  };

  // ---------- @ 标签页 ----------

  const visibleCandidates = mention
    ? filterTabs(candidates, mention.query).filter((c) => !tabs.some((t) => t.tabId === c.tabId))
    : [];
  const pickIdx = Math.min(pickIndex, Math.max(visibleCandidates.length - 1, 0));

  /** 根据输入框内容和光标位置，决定是否打开 / 更新标签页列表 */
  const updateMention = (text: string, caret: number) => {
    const m = findMention(text, caret);
    if (m && !mention) void listCandidateTabs().then(setCandidates);
    if (m?.query !== mention?.query) setPickIndex(0);
    setMention(m);
  };

  const setCaret = (pos: number) =>
    setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(pos, pos);
    }, 0);

  const pickTab = (t: MentionedTab) => {
    if (tabs.length >= MAX_MENTIONED_TABS) {
      setError(`最多附上 ${MAX_MENTIONED_TABS} 个标签页`);
    } else {
      const { tabId, title, url, favIconUrl } = t;
      setTabs((prev) => [...prev, { tabId, title, url, favIconUrl }]);
    }
    // 把输入框里的 "@关键词" 删掉
    if (mention) {
      const caret = inputRef.current?.selectionStart ?? input.length;
      setInput(input.slice(0, mention.start) + input.slice(caret));
      setCaret(mention.start);
    }
    setMention(null);
  };

  /** 输入框旁的 @ 按钮：在光标处插入一个 @，效果和手动输入一样 */
  const insertAt = () => {
    const caret = inputRef.current?.selectionStart ?? input.length;
    const before = input.slice(0, caret);
    const ins = before && !/\s$/.test(before) ? ' @' : '@';
    const next = before + ins + input.slice(caret);
    setInput(next);
    setCaret(caret + ins.length);
    updateMention(next, caret + ins.length);
  };

  const onInputKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (mention) {
      const n = visibleCandidates.length;
      if (e.key === 'ArrowDown' && n) {
        e.preventDefault();
        return setPickIndex((pickIdx + 1) % n);
      }
      if (e.key === 'ArrowUp' && n) {
        e.preventDefault();
        return setPickIndex((pickIdx - 1 + n) % n);
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && n) {
        e.preventDefault();
        return pickTab(visibleCandidates[pickIdx]!);
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        return setMention(null);
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  };

  const updateSettings = async (s: Settings) => {
    setSettings(s);
    await saveSettings(s);
  };

  // ---------- 界面 ----------

  if (!settings) return null;

  if (view === 'settings') {
    return (
      <SettingsView
        settings={settings}
        onCancel={() => setView('chat')}
        onSave={async (s) => {
          await updateSettings(s);
          setView('chat');
        }}
      />
    );
  }

  if (view === 'history') {
    return (
      <HistoryView
        currentId={convId}
        onBack={() => setView('chat')}
        onOpen={async (id) => {
          stop();
          await showConversation(id);
          setView('chat');
        }}
        onDeleted={(ids) => {
          if (ids === 'all' || (convId && ids.includes(convId))) newChat();
        }}
      />
    );
  }

  const toolResults = new Map<string, string>();
  for (const m of messages) if (m.role === 'tool') toolResults.set(m.tool_call_id, m.content);

  return (
    <div className="app">
      <header className="header">
        <span className="title">AI 助手</span>
        <button className="tool-button" title="新对话" onClick={newChat}>
          <NewChatIcon />
        </button>
        <button className="tool-button" title="历史对话" onClick={() => setView('history')}>
          <HistoryIcon />
        </button>
        <button className="tool-button" title="设置" onClick={() => setView('settings')}>
          <SettingsIcon />
        </button>
      </header>

      <div className="messages-wrap">
      <div
        className="messages"
        ref={listRef}
        onScroll={onMessagesScroll}
        // 滚轮往上时立即停止跟随，不用等滚动事件，避免和正在输出的内容抢位置
        onWheel={(e) => {
          if (e.deltaY < 0 && listRef.current && listRef.current.scrollTop > 0) {
            stickRef.current = false;
            setShowJump(true);
          }
        }}
      >
        {!model && (
          <div className="notice">
            还没有配置模型，配置后才能对话。
            <button onClick={() => setView('settings')}>去设置</button>
          </div>
        )}
        {model && messages.length === 0 && (
          <div className="empty">
            试试：“总结一下当前页面”，或者在网页上选中一段文字，点“问问 AI”
          </div>
        )}
        {messages.map((m, i) => {
          if (m.role === 'user') {
            // 没有 display 字段的多模态消息是 agent 自动附上的截图
            if (typeof m.content !== 'string' && m.display === undefined) {
              return (
                <div key={i} className="msg shots">
                  {imagesOf(m.content).map((url, j) => <img key={j} src={url} alt="截图" />)}
                </div>
              );
            }
            const pics = imagesOf(m.content);
            return (
              <div key={i} className="msg user">
                {!!m.tabs?.length && (
                  <div className="tab-chips">
                    {m.tabs.map((t) => <TabChip key={t.tabId} tab={t} />)}
                  </div>
                )}
                {m.quote && <div className="quote" title={m.quote.title}>{m.quote.text}</div>}
                {!!m.files?.length && (
                  <div className="file-chips">
                    {m.files.map((f) => <FileChip key={f.id} file={f} />)}
                  </div>
                )}
                {!!pics.length && (
                  <div className="msg-images">
                    {pics.map((url, j) => <img key={j} src={url} alt="图片" />)}
                  </div>
                )}
                {m.display ?? (typeof m.content === 'string' ? m.content : '')}
              </div>
            );
          }
          if (m.role !== 'assistant') return null;
          return (
            <div key={i} className="msg assistant">
              {m.reasoning_content && (
                <details className="reasoning">
                  <summary>思考过程</summary>
                  <div>{m.reasoning_content}</div>
                </details>
              )}
              {m.content && <Markdown text={m.content} />}
              {m.tool_calls?.map((c) => (
                <ToolCallRow key={c.id} call={c} status={toolStatus[c.id]} result={toolResults.get(c.id)} />
              ))}
            </div>
          );
        })}
        {draft && (
          <div className="msg assistant">
            {draft.reasoning && !draft.content && <div className="reasoning-live">思考中：{draft.reasoning.slice(-200)}</div>}
            {draft.content && <Markdown text={draft.content} />}
          </div>
        )}
        {running && !draft && !pendingCall && <div className="thinking">{phase ?? '处理中…'}</div>}
        {pendingCall && (
          <div className="approval">
            <div>是否允许执行：{describeToolCall(pendingCall)}</div>
            <div className="approval-buttons">
              <button className="primary" onClick={() => resolveApproval(true)}>允许</button>
              <button onClick={() => resolveApproval(false)}>拒绝</button>
            </div>
          </div>
        )}
        {error && <div className="error">{error}</div>}
      </div>
        {showJump && (
          <button className="jump-bottom" title="回到底部" onClick={() => scrollToBottom(true)}>
            <ChevronDownIcon size={18} />
          </button>
        )}
      </div>

      <footer
        className={`composer ${dragging ? 'dragging' : ''}`}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return;
          e.preventDefault(); // 允许放下
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(e) => {
          setDragging(false);
          const dropped = Array.from(e.dataTransfer.files);
          if (!dropped.length) return;
          e.preventDefault();
          addAnyFiles(dropped);
        }}
      >
        {mention && (
          <TabPicker items={visibleCandidates} index={pickIdx} onPick={pickTab} onHover={setPickIndex} />
        )}
        {(!!files.length || !!filesLoading) && (
          <div className="file-chips">
            {files.map((f) => (
              <FileChip key={f.id} file={f} onRemove={() => setFiles((prev) => prev.filter((x) => x.id !== f.id))} />
            ))}
            {!!filesLoading && <span className="file-chip loading">正在解析 {filesLoading} 个文件…</span>}
          </div>
        )}
        {(!!images.length || imagesLoading) && (
          <div className="image-thumbs">
            {images.map((url, i) => (
              <div key={i} className="image-thumb">
                <img src={url} alt={`图片 ${i + 1}`} />
                <button
                  className="icon"
                  title="移除图片"
                  onClick={() => setImages((prev) => prev.filter((_, j) => j !== i))}
                >
                  ✕
                </button>
              </div>
            ))}
            {imagesLoading && <div className="image-thumb loading">处理中…</div>}
          </div>
        )}
        {!!images.length && model && !model.supportsVision && (
          <div className="vision-hint">
            「{model.name}」没有开启图片输入，发送前请切换模型，或在设置里勾选"支持图片输入"。
          </div>
        )}
        {!!tabs.length && (
          <div className="tab-chips">
            {tabs.map((t) => (
              <TabChip key={t.tabId} tab={t} onRemove={() => setTabs((prev) => prev.filter((x) => x.tabId !== t.tabId))} />
            ))}
          </div>
        )}
        {quote && (
          <div className="quote-chip" title={`${quote.title}\n${quote.url}`}>
            <span className="quote-chip-text">“{quote.text}”</span>
            <button className="icon" title="移除引用" onClick={() => setQuote(null)}>✕</button>
          </div>
        )}
        <textarea
          ref={inputRef}
          value={input}
          placeholder={
            quote
              ? '针对这段文字提问，直接发送则解释它'
              : tabs.length
                ? '针对这些标签页提问，直接发送则总结'
                : images.length
                  ? '针对图片提问，直接发送则描述图片'
                  : files.length
                    ? '针对文件提问，直接发送则总结'
                    : '输入消息，按 @ 选择标签页，可粘贴图片或文件，Enter 发送'
          }
          onChange={(e) => {
            setInput(e.target.value);
            updateMention(e.target.value, e.target.selectionStart);
          }}
          onPaste={(e) => {
            // 剪贴板里有文件（截图、复制的图片或文件）就附上；纯文字照常粘贴
            const pasted = Array.from(e.clipboardData.files);
            if (!pasted.length) return;
            e.preventDefault();
            addAnyFiles(pasted);
          }}
          onSelect={(e) => updateMention(e.currentTarget.value, e.currentTarget.selectionStart)}
          onBlur={() => setMention(null)}
          onKeyDown={onInputKeyDown}
        />
        <div className="composer-bar">
          <button className="tool-button" title="选择标签页（也可以直接输入 @）" onClick={insertAt}>
            <AtIcon />
          </button>
          <button
            className="tool-button"
            title="添加文件或图片（也可以直接粘贴或拖进来）"
            onClick={() => fileInputRef.current?.click()}
          >
            <PaperclipIcon />
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept={FILE_ACCEPT}
            multiple
            hidden
            onChange={(e) => {
              addAnyFiles(Array.from(e.target.files ?? []));
              e.target.value = ''; // 允许再次选择同一个文件
            }}
          />
          <label className="approve-toggle" title="哪些工具调用需要你点允许">
            <ShieldCheckIcon size={16} />
            <select
              value={settings.approvalMode}
              onChange={(e) => updateSettings({ ...settings, approvalMode: e.target.value as ApprovalMode })}
            >
              {APPROVAL_OPTIONS.map(([v, label]) => (
                <option key={v} value={v}>{label}</option>
              ))}
            </select>
            <ChevronDownIcon size={14} className="chevron" />
          </label>
          <ModelPicker
            models={settings.models}
            active={model}
            onSelectModel={(id) => updateSettings({ ...settings, activeModelId: id })}
            onSetLevel={(id, level) =>
              updateSettings({
                ...settings,
                models: settings.models.map((m) => (m.id === id ? { ...m, thinkingLevel: level } : m)),
              })
            }
          />
          {running ? (
            <button className="send" onClick={stop}>停止</button>
          ) : (
            <button
              className="send primary"
              disabled={
                !model ||
                imagesLoading ||
                !!filesLoading ||
                (!input.trim() && !quote && !tabs.length && !images.length && !files.length)
              }
              title={model ? '' : '先在设置里添加模型'}
              onClick={() => void send()}
            >
              发送
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}
