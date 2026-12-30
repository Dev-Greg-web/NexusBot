import { File, FileCode, FileText, X } from 'lucide-react';
import type { ChatAttachment, ChatAttachmentMeta } from '../../types/ai';
import { formatFileSize, truncateFileName } from '../../utils/attachments';

interface AttachmentStripProps {
  attachments: Array<ChatAttachment | ChatAttachmentMeta>;
  onRemove?: (id: string) => void;
  compact?: boolean;
}

function isCodeFile(name: string): boolean {
  return /\.(ts|tsx|js|jsx|mjs|cjs|py|json|html|css|scss|sql|sh|yml|yaml)$/i.test(name);
}

export function AttachmentStrip({ attachments, onRemove, compact = false }: AttachmentStripProps) {
  if (attachments.length === 0) return null;

  return (
    <div className={`flex flex-wrap gap-1.5 ${compact ? 'mb-1.5' : 'px-2 pt-2 pb-1'}`}>
      {attachments.map((att) => {
        const dataUrl = 'dataUrl' in att ? att.dataUrl : undefined;
        const showThumb = att.kind === 'image' && Boolean(dataUrl);
        return (
          <div
            key={att.id}
            title={`${att.name} (${formatFileSize(att.size)})`}
            className="flex max-w-[210px] items-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1 text-[11.5px] text-[var(--nx-text-secondary)]"
          >
            {showThumb ? (
              <img
                src={dataUrl}
                alt={att.name}
                className="h-6 w-6 shrink-0 rounded object-cover border border-white/10"
              />
            ) : isCodeFile(att.name) ? (
              <FileCode className="h-3.5 w-3.5 shrink-0 text-cyan-400" aria-hidden="true" />
            ) : att.kind === 'text' ? (
              <FileText className="h-3.5 w-3.5 shrink-0 text-sky-400" aria-hidden="true" />
            ) : (
              <File className="h-3.5 w-3.5 shrink-0 text-[var(--nx-text-muted)]" aria-hidden="true" />
            )}
            <div className="min-w-0 flex-1 leading-tight">
              <p className="truncate font-medium text-[var(--nx-text)]">
                {truncateFileName(att.name, compact ? 18 : 22)}
              </p>
              <p className="text-[10px] text-[var(--nx-text-muted)]">{formatFileSize(att.size)}</p>
            </div>
            {onRemove && (
              <button
                type="button"
                onClick={() => onRemove(att.id)}
                aria-label={`Usuń załącznik ${att.name}`}
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[var(--nx-text-muted)] hover:bg-white/10 hover:text-[var(--nx-text)] cursor-pointer"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
