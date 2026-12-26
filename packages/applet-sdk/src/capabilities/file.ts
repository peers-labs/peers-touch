import type { BridgeAdapter } from '../adapter.js';

export interface FileEntry {
  path: string;
  kind: 'file' | 'directory';
  sizeBytes: number;
}

export interface FileReadOptions {
  path: string;
}

export interface FileReadResult {
  path: string;
  content: string;
  sizeBytes: number;
  encoding: 'utf8';
}

export interface FileWriteOptions {
  path: string;
  content: string;
}

export interface FileWriteResult {
  path: string;
  sizeBytes: number;
}

export interface FileListOptions {
  path?: string;
}

export interface FileInfo {
  quotaBytes: number;
  usedBytes: number;
  entries: FileEntry[];
}

/** A native file-type filter shown in the host picker. */
export interface FilePickFilter {
  /** Human-readable filter label, e.g. "Images". */
  label?: string;
  /** Lowercase extensions without a leading dot, e.g. ["png", "jpg"]. */
  extensions?: string[];
  /** MIME types or categories the host should accept (best-effort). */
  mimeTypes?: string[];
}

export interface FilePickOptions {
  /** Allow selecting more than one file. Defaults to false. */
  multiple?: boolean;
  /** Native picker filters. When omitted the host shows all files. */
  filters?: FilePickFilter[];
  /** Reject (or truncate-policy) files larger than this many bytes. */
  maxBytes?: number;
}

/**
 * A file chosen by the user and imported into the applet sandbox by the host.
 * `path` is a sandbox-relative path under the applet file root; the host owns
 * the native path and never exposes it to the applet.
 */
export interface PickedFile {
  /** Original file name with path separators stripped. */
  name: string;
  /** Best-effort MIME type, e.g. "image/png"; "application/octet-stream" if unknown. */
  mimeType: string;
  sizeBytes: number;
  /** Sandbox-relative imported path usable with the file/network capabilities. */
  path: string;
}

export interface FilePickResult {
  files: PickedFile[];
}

export interface FileAPI {
  read(input: FileReadOptions): Promise<FileReadResult>;
  write(input: FileWriteOptions): Promise<FileWriteResult>;
  delete(input: FileReadOptions): Promise<void>;
  list(input?: FileListOptions): Promise<FileEntry[]>;
  getInfo(): Promise<FileInfo>;
  /**
   * Open the host native file picker and import the selection into the applet
   * sandbox. Resolves with an empty list when the user cancels. The host is the
   * trust boundary: it enforces filters and size limits and never returns the
   * native absolute path.
   */
  pick(options?: FilePickOptions): Promise<FilePickResult>;
}

export function createFileAPI(adapter: BridgeAdapter): FileAPI {
  return {
    read(input: FileReadOptions): Promise<FileReadResult> {
      return adapter.invoke('file.read', input as unknown as Record<string, unknown>) as Promise<FileReadResult>;
    },
    write(input: FileWriteOptions): Promise<FileWriteResult> {
      return adapter.invoke('file.write', input as unknown as Record<string, unknown>) as Promise<FileWriteResult>;
    },
    delete(input: FileReadOptions): Promise<void> {
      return adapter.invoke('file.delete', input as unknown as Record<string, unknown>) as Promise<void>;
    },
    list(input: FileListOptions = {}): Promise<FileEntry[]> {
      return adapter.invoke('file.list', input as unknown as Record<string, unknown>) as Promise<FileEntry[]>;
    },
    getInfo(): Promise<FileInfo> {
      return adapter.invoke('file.getInfo') as Promise<FileInfo>;
    },
    pick(options: FilePickOptions = {}): Promise<FilePickResult> {
      return adapter.invoke('file.pick', options as unknown as Record<string, unknown>) as Promise<FilePickResult>;
    },
  };
}
