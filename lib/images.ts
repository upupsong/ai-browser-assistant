/** 输入框里粘贴 / 拖入 / 选择的图片：压缩成 data URL，拼进发给模型的消息 */
import type { ContentPart } from './types';

export const MAX_IMAGES = 6;
/** 长边超过这个像素就缩小；多数视觉模型内部也会缩到 2000px 左右 */
const MAX_SIDE = 2048;
/** 小于这个大小且尺寸不超限的 PNG / JPEG / WebP / GIF 原样使用 */
const KEEP_ORIGINAL_BYTES = 1.5 * 1024 * 1024;

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** 把图片文件转成 data URL；太大时缩小并转成 JPEG，减少请求体积和存储占用 */
export async function imageToDataUrl(file: Blob): Promise<string> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error(`无法识别的图片格式${file.type ? `（${file.type}）` : ''}`);
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size <= KEEP_ORIGINAL_BYTES && /^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
    bitmap.close();
    return readAsDataUrl(file);
  }
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff'; // JPEG 没有透明通道，透明部分填白色
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  return readAsDataUrl(await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 }));
}

/** 文字 + 图片组成多模态消息内容；没有图片时就是纯文本 */
export function buildContent(text: string, images: string[]): string | ContentPart[] {
  if (!images.length) return text;
  return [{ type: 'text', text }, ...images.map((url) => ({ type: 'image_url' as const, image_url: { url } }))];
}

/** 替换消息内容里的文字部分，图片保持不变 */
export function replaceText(content: string | ContentPart[], text: string): string | ContentPart[] {
  if (typeof content === 'string') return text;
  return content.map((p) => (p.type === 'text' ? { ...p, text } : p));
}

export function imagesOf(content: string | ContentPart[]): string[] {
  return typeof content === 'string' ? [] : content.flatMap((p) => (p.type === 'image_url' ? [p.image_url.url] : []));
}

export function defaultImageQuestion(count: number): string {
  return count > 1 ? '描述一下这些图片' : '描述一下这张图片';
}
