import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'wxt';

/** pdf.js 解析中文 PDF 需要的字符映射表和标准字体，打包进扩展的 pdfjs/ 目录 */
const PDFJS_DIR = resolve('node_modules/pdfjs-dist');
const pdfjsAssets = (sub: string) =>
  readdirSync(resolve(PDFJS_DIR, sub)).map((name) => ({
    absoluteSrc: resolve(PDFJS_DIR, sub, name),
    relativeDest: `pdfjs/${sub}/${name}`,
  }));

// See https://wxt.dev/api/reference/wxt/interfaces/inlineconfig.html
export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  hooks: {
    'build:publicAssets': (_wxt, files) => {
      files.push(...pdfjsAssets('cmaps'), ...pdfjsAssets('standard_fonts'));
    },
  },
  manifest: {
    name: 'AI 浏览器助手',
    description: '侧边栏 AI 助手，可自行配置 OpenAI 兼容模型，能搜索、打开并读取网页',
    // 点击工具栏图标时打开侧边栏（见 background.ts）
    action: { default_title: '打开 AI 助手' },
    // 快捷键唤起侧边栏：_execute_action 等同于点击扩展图标。不预设按键，避免和其他快捷键冲突，
    // 用户在浏览器的扩展快捷键页面里自己设置
    commands: { _execute_action: { description: '打开 AI 助手侧边栏' } },
    permissions: ['sidePanel', 'storage', 'unlimitedStorage', 'tabs', 'tabGroups', 'scripting', 'debugger'],
    // 允许请求任意模型 API（不受跨域限制），并允许向任意网页注入脚本读取内容
    host_permissions: ['<all_urls>'],
  },
});
