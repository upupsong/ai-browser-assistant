/**
 * 输入框附件里的文档：在本地把文件转成文字，再拼进发给模型的消息。
 *
 * 为什么不直接把文件发给模型：各家接口对文件的支持不统一（OpenAI 能收 PDF，
 * Kimi / 通义要先走各自的上传接口，多数兼容接口不收文件），本地提取文字后任何模型都能用。
 * 代价是 PDF 里的图片和排版会丢失，扫描件没有文字可提取。
 */
import type { AttachedFileInfo, FileKind } from './types';

export const MAX_FILES = 5;
const MAX_FILE_BYTES = 30 * 1024 * 1024;
/** 所有文件正文加起来的上限（字符），按文件数平分 */
const TOTAL_TEXT_LIMIT = 60000;
const PER_FILE_LIMIT = 40000;

export interface AttachedFile extends AttachedFileInfo {
  /** 提取出的全部文字（发送时再按上限截断） */
  text: string;
}

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'jsonl', 'xml', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf',
  'log', 'html', 'htm', 'css', 'scss', 'less', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'vue', 'svelte',
  'py', 'java', 'kt', 'kts', 'scala', 'go', 'rs', 'c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'hh', 'cs', 'm', 'mm',
  'swift', 'rb', 'php', 'pl', 'lua', 'r', 'dart', 'sql', 'sh', 'bash', 'zsh', 'ps1', 'bat', 'cmd',
  'cmake', 'pro', 'pri', 'qml', 'gradle', 'properties', 'env', 'gitignore', 'dockerfile', 'makefile', 'proto', 'tex',
]);

/** 📎 选择文件时的过滤条件 */
export const FILE_ACCEPT = ['image/*', '.pdf', '.docx', '.pptx', '.xlsx', ...[...TEXT_EXTENSIONS].map((e) => `.${e}`)].join(',');

function extOf(name: string): string {
  const base = name.toLowerCase().split(/[\\/]/).pop() ?? '';
  if (!base.includes('.')) return base; // Makefile、Dockerfile 这类没有扩展名的
  return base.slice(base.lastIndexOf('.') + 1);
}

export function fileKind(file: File): FileKind | null {
  const ext = extOf(file.name);
  if (ext === 'pdf' || file.type === 'application/pdf') return 'pdf';
  if (ext === 'docx') return 'docx';
  if (ext === 'pptx') return 'pptx';
  if (ext === 'xlsx') return 'xlsx';
  if (TEXT_EXTENSIONS.has(ext) || file.type.startsWith('text/') || /\/(json|xml|javascript)$/.test(file.type)) return 'text';
  return null;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// ---------- 各格式的文字提取 ----------

/** 文本文件：先按 UTF-8 解码，不合法时按 GBK（Windows 上常见的中文编码） */
async function readText(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  if (buf.subarray(0, 8000).includes(0)) throw new Error('看起来是二进制文件，不是文本');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^\uFEFF/, '');
  } catch {
    return new TextDecoder('gbk').decode(buf);
  }
}

async function readPdf(file: File): Promise<{ text: string; pages: number }> {
  // 按需加载 pdf.js（约 1.7 MB），不用 PDF 时不影响侧边栏打开速度
  const pdfjs = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    // 中文等 CJK 字体的 PDF 要靠字符映射表才能取出正确的文字（文件在 wxt.config.ts 里打包进扩展）
    cMapUrl: `${location.origin}/pdfjs/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${location.origin}/pdfjs/standard_fonts/`,
  });
  let doc;
  try {
    doc = await task.promise;
  } catch (e) {
    await task.destroy();
    const name = (e as Error).name;
    throw new Error(name === 'PasswordException' ? '这个 PDF 有密码保护' : `PDF 解析失败：${(e as Error).message}`);
  }
  try {
    const parts: string[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      let line = '';
      const lines: string[] = [];
      for (const item of content.items) {
        if (!('str' in item)) continue;
        line += item.str;
        if (item.hasEOL) {
          lines.push(line);
          line = '';
        }
      }
      if (line) lines.push(line);
      parts.push(`--- 第 ${i} 页 ---\n${lines.join('\n').trim()}`);
      page.cleanup();
    }
    return { text: parts.join('\n\n'), pages: doc.numPages };
  } finally {
    await task.destroy(); // pdf.js 6 起，释放文档要调用加载任务的 destroy
  }
}

/** docx / pptx / xlsx 都是 zip 包，里面是 XML */
async function unzip(file: File): Promise<Record<string, Uint8Array>> {
  const { unzipSync } = await import('fflate');
  try {
    return unzipSync(new Uint8Array(await file.arrayBuffer()));
  } catch {
    throw new Error('文件已损坏，或者是加密的文档');
  }
}

function parseXml(bytes: Uint8Array | undefined): Document | null {
  if (!bytes) return null;
  return new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'application/xml');
}

/** 按本地名取元素，忽略命名空间前缀（w:p、a:t 等） */
const byTag = (root: Document | Element, name: string) => Array.from(root.getElementsByTagNameNS('*', name));

/** Word：段落按行输出，表格单元格用制表符分隔 */
function docxText(files: Record<string, Uint8Array>): string {
  const doc = parseXml(files['word/document.xml']);
  if (!doc) throw new Error('不是有效的 Word 文档');
  const body = byTag(doc, 'body')[0];
  if (!body) return '';
  const paraText = (p: Element) => {
    let s = '';
    const walk = (n: Element) => {
      for (const c of Array.from(n.children)) {
        if (c.localName === 't') s += c.textContent ?? '';
        else if (c.localName === 'tab') s += '\t';
        else if (c.localName === 'br' || c.localName === 'cr') s += '\n';
        else walk(c);
      }
    };
    walk(p);
    return s;
  };
  const out: string[] = [];
  const walkBlocks = (n: Element) => {
    for (const c of Array.from(n.children)) {
      if (c.localName === 'p') out.push(paraText(c));
      else if (c.localName === 'tbl') {
        for (const tr of byTag(c, 'tr')) {
          out.push(byTag(tr, 'tc').map((tc) => byTag(tc, 'p').map(paraText).join(' ')).join('\t'));
        }
      } else walkBlocks(c);
    }
  };
  walkBlocks(body);
  return out.join('\n');
}

/** PowerPoint：按页输出每页的文字 */
function pptxText(files: Record<string, Uint8Array>): { text: string; pages: number } {
  const slides = Object.keys(files)
    .filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k))
    .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
  if (!slides.length) throw new Error('不是有效的 PowerPoint 文档');
  const parts = slides.map((k, i) => {
    const doc = parseXml(files[k])!;
    const paras = byTag(doc, 'p').map((p) => byTag(p, 't').map((t) => t.textContent ?? '').join('')).filter(Boolean);
    return `--- 第 ${i + 1} 页 ---\n${paras.join('\n')}`;
  });
  return { text: parts.join('\n\n'), pages: slides.length };
}

/** Excel：按工作表输出，每行单元格用制表符分隔 */
function xlsxText(files: Record<string, Uint8Array>): { text: string; pages: number } {
  const wb = parseXml(files['xl/workbook.xml']);
  if (!wb) throw new Error('不是有效的 Excel 文档');
  const shared = byTag(parseXml(files['xl/sharedStrings.xml']) ?? wb, 'si').map((si) =>
    byTag(si, 't').map((t) => t.textContent ?? '').join(''),
  );
  // 工作表 id → 文件路径
  const rels = new Map(
    byTag(parseXml(files['xl/_rels/workbook.xml.rels']) ?? wb, 'Relationship').map((r) => [
      r.getAttribute('Id'),
      r.getAttribute('Target') ?? '',
    ]),
  );
  const sheets = byTag(wb, 'sheet');
  const parts = sheets.map((s) => {
    // r:id 属性带命名空间前缀，按本地名 id 取（sheetId 的本地名是 sheetId，不会混淆）
    const rid = Array.from(s.attributes).find((a) => a.localName === 'id')?.value ?? null;
    const target = (rels.get(rid) ?? '').replace(/^\/?(xl\/)?/, '');
    const doc = parseXml(files[`xl/${target}`]);
    const rows = doc
      ? byTag(doc, 'row').map((row) =>
          byTag(row, 'c')
            .map((c) => {
              const t = c.getAttribute('t');
              const v = byTag(c, 'v')[0]?.textContent ?? '';
              if (t === 's') return shared[Number(v)] ?? '';
              if (t === 'inlineStr') return byTag(c, 't').map((x) => x.textContent ?? '').join('');
              if (t === 'b') return v === '1' ? 'TRUE' : 'FALSE';
              return v;
            })
            .join('\t'),
        )
      : [];
    return `--- 工作表：${s.getAttribute('name') ?? ''} ---\n${rows.join('\n')}`;
  });
  return { text: parts.join('\n\n'), pages: sheets.length };
}

/** 解析一个文件，返回提取出的文字 */
export async function readAttachedFile(file: File): Promise<AttachedFile> {
  const kind = fileKind(file);
  if (!kind) {
    const ext = extOf(file.name);
    const hint = ext === 'doc' || ext === 'ppt' || ext === 'xls' ? '，可以另存为新版 Office 格式（docx / pptx / xlsx）或 PDF 后再添加' : '';
    throw new Error(`暂不支持 .${ext} 文件${hint}`);
  }
  if (file.size > MAX_FILE_BYTES) throw new Error(`文件超过 ${formatSize(MAX_FILE_BYTES)}`);

  let text = '';
  let pages: number | undefined;
  if (kind === 'text') text = await readText(file);
  else if (kind === 'pdf') ({ text, pages } = await readPdf(file));
  else {
    const files = await unzip(file);
    if (kind === 'docx') text = docxText(files);
    else ({ text, pages } = (kind === 'pptx' ? pptxText : xlsxText)(files));
  }
  text = text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const empty = !text.replace(/--- .+ ---/g, '').trim();
  return {
    id: crypto.randomUUID(),
    name: file.name,
    size: file.size,
    kind,
    ...(pages ? { pages } : {}),
    chars: text.length,
    ...(empty ? { note: kind === 'pdf' ? '没有可提取的文字，可能是扫描件' : '没有文字内容' } : {}),
    text,
  };
}

/** 发送时拼成给模型看的文件内容 */
export function buildFileContext(files: AttachedFile[]): string {
  const perFile = Math.min(PER_FILE_LIMIT, Math.floor(TOTAL_TEXT_LIMIT / files.length));
  const parts = files.map((f, i) => {
    const head = `[文件 ${i + 1}] ${f.name}（${formatSize(f.size)}${f.pages ? `，${f.pages} ${f.kind === 'xlsx' ? '个工作表' : '页'}` : ''}）`;
    if (f.note) return `${head}\n（${f.note}）`;
    const cut = f.text.length > perFile;
    return `${head}\n"""\n${cut ? f.text.slice(0, perFile) : f.text}\n"""${cut ? `\n（内容过长，只附上了前 ${perFile} 个字，共 ${f.chars} 字）` : ''}`;
  });
  return `用户附上了以下文件的内容：\n\n${parts.join('\n\n')}`;
}

export function defaultFileQuestion(count: number): string {
  return count > 1 ? '总结并对比这些文件的内容' : '总结一下这个文件';
}

/** 只保留界面显示需要的信息（不含正文），存进消息里 */
export function fileInfo(f: AttachedFile): AttachedFileInfo {
  const { text, ...info } = f;
  return info;
}
