import { formatSize } from '@/lib/files';
import type { AttachedFileInfo, FileKind } from '@/lib/types';

const ICONS: Record<FileKind, string> = { pdf: '📕', docx: '📘', pptx: '📙', xlsx: '📗', text: '📄' };

/** 一个附件文件的小卡片；传了 onRemove 显示删除按钮 */
export default function FileChip({ file, onRemove }: { file: AttachedFileInfo; onRemove?: () => void }) {
  const unit = file.kind === 'xlsx' ? '个工作表' : '页';
  const detail = [formatSize(file.size), file.pages ? `${file.pages} ${unit}` : '', file.note ? '' : `${file.chars} 字`]
    .filter(Boolean)
    .join(' · ');
  return (
    <span className={`file-chip ${file.note ? 'warn' : ''}`} title={file.note ? `${file.name}\n${file.note}` : file.name}>
      <span className="file-icon">{ICONS[file.kind]}</span>
      <span className="file-text">
        <span className="file-name">{file.name}</span>
        <span className="file-detail">{file.note ?? detail}</span>
      </span>
      {onRemove && (
        <button className="icon" title="移除文件" onClick={onRemove}>
          ✕
        </button>
      )}
    </span>
  );
}
