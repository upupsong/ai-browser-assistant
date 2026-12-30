# AI 浏览器助手

Chrome / Edge 侧边栏 AI 助手。模型可自行配置（任意 OpenAI 兼容接口），能搜索网页、在后台 "AI" 标签页分组里打开网页并读取正文。

## 开发

```powershell
pnpm install
pnpm dev        # 启动开发模式，会自动打开一个装好扩展的 Chrome，改代码自动重载
pnpm build      # 生产构建，输出到 .output/chrome-mv3
pnpm compile    # TypeScript 类型检查
```

## 装到自己的浏览器

1. `pnpm build`
2. 打开 `chrome://extensions`（Edge 是 `edge://extensions`），打开"开发者模式"
3. 点"加载已解压的扩展程序"，选择 `.output/chrome-mv3` 目录
4. 点工具栏上的扩展图标打开侧边栏，首次打开会进入设置页添加模型

代码改动后重新 `pnpm build`，再在扩展管理页点刷新按钮。

## 目录

完整的设计与实现说明见 [docs/设计与实现.md](docs/设计与实现.md)。可以点着看的讲解页在 [docs/guide/index.html](docs/guide/index.html)，讲解视频是 [docs/guide/讲解.mp4](docs/guide/讲解.mp4)。

| 文件 | 作用 |
|---|---|
| `wxt.config.ts` | 扩展名称、权限（manifest 由 WXT 根据它生成） |
| `entrypoints/background.ts` | 后台脚本：点击图标时打开侧边栏；收到划词工具栏的点击后打开侧边栏并转交选中文字 |
| `entrypoints/selection.content.ts` | 注入到每个网页：选中文字后显示"翻译 / 解释 / 问问 AI"浮动工具栏 |
| `lib/quote.ts` | 选中文字的提示词拼接，以及侧边栏领取后台转交的引用 |
| `lib/mentions.ts` | 输入框 `@` 标签页：候选列表、识别 `@关键词`、发送时读取标签页正文 |
| `lib/thinking.ts` | 思考强度：按服务商把"关闭 / 低 / 高"等档位换算成请求参数，按 Base URL 自动识别服务商 |
| `lib/images.ts` | 粘贴 / 拖入 / 选择的图片：压缩成 data URL，拼成多模态消息 |
| `lib/files.ts` | 附加的文档：在本地提取 PDF、Word、PPT、Excel 和文本文件的文字 |
| `lib/sites.ts` | 禁用划词工具栏的网站：整理和匹配主机名 |
| `lib/zoom.ts` | 侧边栏界面缩放 |
| `lib/theme.ts` | 界面主题：浅色 / 深色 / 跟随系统 |
| `lib/balance.ts` | 查询 DeepSeek、Kimi、OpenRouter 的 API 余额 |
| `entrypoints/sidepanel/icons.tsx` | 线条图标（内联 SVG） |
| `entrypoints/sidepanel/FileChip.tsx` | 文件附件的小卡片 |
| `entrypoints/sidepanel/ModelPicker.tsx` | 输入框下方的模型按钮和弹层：选模型、调思考强度 |
| `entrypoints/sidepanel/TabMention.tsx` | `@` 弹出的标签页列表和标签页小卡片 |
| `entrypoints/sidepanel/App.tsx` | 侧边栏聊天界面 |
| `entrypoints/sidepanel/Settings.tsx` | 模型 / 搜索引擎 / 审批设置 |
| `lib/llm.ts` | 调用 `/chat/completions`，解析流式 SSE 和分片的工具调用 |
| `lib/agent.ts` | Agent 循环：模型 → 工具 → 模型 … 直到给出回答；按审批模式决定是否要用户确认 |
| `lib/tools.ts` | 工具定义和分发；搜索 / 打开 / 读取网页的实现 |
| `lib/browserControl.ts` | 操作网页：`list_elements`、`click`、`type_text`、`press_key`、`scroll`、`screenshot` |
| `lib/debugger.ts` | `chrome.debugger` 会话管理：按需连接，任务结束断开，处理用户点"取消" |
| `lib/tabs.ts` | 标签页公共函数：等待加载、AI 分组、后台打开、注入脚本 |
| `lib/settings.ts` | 设置读写（`chrome.storage.local`）和服务商预设 |
| `lib/history.ts` | 对话历史：每个对话存一个 `conv:<id>`，列表存在 `conv:index`，最多保留 200 个 |
| `entrypoints/sidepanel/History.tsx` | 历史对话列表：打开、搜索标题、删除、清空 |

## 说明

- API Key 明文保存在本机浏览器的扩展存储里，不会上传到别处（只发给你配置的模型接口）。
- 对话历史（包括截图和读取到的网页内容）也保存在本机扩展存储里，卸载扩展会一起删除。
- 本地 Ollama 需要设置环境变量 `OLLAMA_ORIGINS=chrome-extension://*` 并重启 Ollama。
- 读取网页用 `chrome.scripting`；点击、输入、按键、截图用 `chrome.debugger`，这时浏览器顶部会显示"已开始调试此浏览器"，任务结束自动断开。点提示条上的"取消"会中止本次任务的网页操作。
- `chrome://`、扩展商店等页面浏览器不允许读取和操作。
- 网页内容会原样发给模型。默认"操作网页需审批"：点击、输入、按键前要你点允许。
