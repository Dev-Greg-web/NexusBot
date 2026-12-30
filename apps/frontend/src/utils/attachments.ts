import type { ChatAttachment, ChatAttachmentMeta } from '../types/ai';

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'json', 'csv', 'js', 'mjs', 'cjs', 'jsx',
  'ts', 'tsx', 'py', 'html', 'css', 'scss', 'xml', 'yaml',
  'yml', 'sql', 'sh', 'bat', 'ps1', 'log', 'env', 'toml', 'ini',
]);

const MAX_TEXT_READ_BYTES = 24_000;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

function makeAttachmentId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `att-${crypto.randomUUID()}`;
  }
  return `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function getExtension(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx + 1).toLowerCase() : '';
}

function isTextFile(file: File): boolean {
  if (file.type.startsWith('text/')) return true;
  if (file.type === 'application/json' || file.type === 'application/xml') return true;
  return TEXT_EXTENSIONS.has(getExtension(file.name));
}

function readAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? '').slice(0, MAX_TEXT_READ_BYTES));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read text file'));
    const slice = file.slice(0, MAX_TEXT_READ_BYTES * 4);
    reader.readAsText(slice);
  });
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });
}

export async function readFilesAsAttachments(fileList: FileList | File[]): Promise<ChatAttachment[]> {
  const files = Array.from(fileList);
  const results: ChatAttachment[] = [];

  for (const file of files) {
    const id = makeAttachmentId();
    const mimeType = file.type || 'application/octet-stream';
    if (mimeType.startsWith('image/') && file.size <= MAX_IMAGE_BYTES) {
      const dataUrl = await readAsDataUrl(file);
      results.push({ id, name: file.name, size: file.size, mimeType, kind: 'image', dataUrl });
    } else if (isTextFile(file)) {
      const textContent = await readAsText(file);
      results.push({ id, name: file.name, size: file.size, mimeType, kind: 'text', textContent });
    } else {
      results.push({ id, name: file.name, size: file.size, mimeType, kind: 'binary' });
    }
  }
  return results;
}

export function toAttachmentMeta(attachments?: ChatAttachment[]): ChatAttachmentMeta[] | undefined {
  if (!attachments || attachments.length === 0) return undefined;
  return attachments.map(({ id, name, size, mimeType, kind }) => ({ id, name, size, mimeType, kind }));
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function truncateFileName(name: string, maxLen = 22): string {
  if (name.length <= maxLen) return name;
  const dot = name.lastIndexOf('.');
  if (dot > 0 && name.length - dot <= 7) {
    const ext = name.slice(dot);
    return `${name.slice(0, Math.max(6, maxLen - ext.length - 1))}…${ext}`;
  }
  return `${name.slice(0, maxLen - 1)}…`;
}
