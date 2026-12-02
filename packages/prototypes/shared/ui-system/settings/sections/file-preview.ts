import { useEffect, useState } from 'react';
import { SELF_FILE_CONTEXT, type FileContextRef } from './file-context';

export type FileCategory = 'document' | 'image' | 'video' | 'audio' | 'archive' | 'other';
export type PreviewFile = {
  id: string; name: string; mime: string; contexts: FileContextRef[];
  bytes: number; updatedAt: string; deleted: boolean; expiresAt: string | null;
};
export const INITIAL_FILES: PreviewFile[] = [
  { id: 'f1', name: '番茄育苗手册.pdf', mime: 'application/pdf', contexts: [{ kind: 'group', id: 'cv-seed' }],
    bytes: 2516582, updatedAt: '2026-11-02T10:00', deleted: false, expiresAt: null },
  { id: 'f2', name: '罗勒苗交换清单.xlsx', mime: 'application/vnd.ms-excel', contexts: [{ kind: 'user', id: 'p-suhe' }],
    bytes: 88064, updatedAt: '2026-10-28T08:00', deleted: false, expiresAt: '2027-01-01T00:00' },
  { id: 'f3', name: '书架值班排期.png', mime: 'image/png', contexts: [{ kind: 'post', id: 'mo-2' }],
    bytes: 1153434, updatedAt: '2026-10-21T09:00', deleted: false, expiresAt: null },
  { id: 'f4', name: '旧协议草稿.md', mime: 'text/markdown', contexts: [SELF_FILE_CONTEXT],
    bytes: 12288, updatedAt: '2026-09-14T12:00', deleted: true, expiresAt: null },
];
export const FILE_CATEGORIES: readonly FileCategory[] = ['document', 'image', 'video', 'audio', 'archive', 'other'];
export function fileCategory(file: Pick<PreviewFile, 'mime' | 'name'>): FileCategory {
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (file.mime.startsWith('image/')) return 'image';
  if (file.mime.startsWith('video/')) return 'video';
  if (file.mime.startsWith('audio/')) return 'audio';
  if (file.mime.startsWith('text/') || /pdf|msword|ms-excel|ms-powerpoint|officedocument|opendocument/.test(file.mime)) return 'document';
  if (/zip|rar|7z|tar|gzip/.test(file.mime)) return 'archive';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'heic'].includes(extension ?? '')) return 'image';
  if (['mp4', 'mov', 'mkv', 'webm', 'avi'].includes(extension ?? '')) return 'video';
  if (['mp3', 'wav', 'm4a', 'flac', 'ogg'].includes(extension ?? '')) return 'audio';
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(extension ?? '')) return 'archive';
  if (['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'md', 'txt', 'csv', 'odt'].includes(extension ?? '')) return 'document';
  return 'other';
}
export function formatFileBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

/** One inventory owner; switching Settings sections retains demo metadata. */
export function useFilePreview() {
  const [files, setFiles] = useState<PreviewFile[]>(() => {
    try {
      const stored: PreviewFile[] = JSON.parse(sessionStorage.getItem('pt-preview-files-v1') ?? 'null');
      if (Array.isArray(stored) && stored.every(file => typeof file.id === 'string' && typeof file.name === 'string'
        && typeof file.mime === 'string' && typeof file.updatedAt === 'string' && typeof file.deleted === 'boolean'
        && Number.isFinite(file.bytes) && file.bytes >= 0 && (file.expiresAt === null || typeof file.expiresAt === 'string'))) {
        // Normalize the previous technical demo in place, retaining uploaded and edited metadata.
        return stored.map(file => ({
          id: file.id, name: file.name, mime: file.mime, bytes: file.bytes, updatedAt: file.updatedAt,
          deleted: file.deleted, expiresAt: file.expiresAt,
          contexts: Array.isArray(file.contexts) && file.contexts.every(context =>
            ['group', 'user', 'post'].includes(context.kind) && typeof context.id === 'string')
            ? file.contexts : INITIAL_FILES.find(item => item.id === file.id)?.contexts ?? [SELF_FILE_CONTEXT],
        }));
      }
    } catch { /* Incompatible or unavailable storage starts a fresh local demo. */ }
    return INITIAL_FILES;
  });
  const [storageUnavailable, setStorageUnavailable] = useState(false);
  useEffect(() => {
    try { sessionStorage.setItem('pt-preview-files-v1', JSON.stringify(files)); setStorageUnavailable(false); }
    catch { setStorageUnavailable(true); }
  }, [files]);
  return { files, setFiles, storageUnavailable };
}
