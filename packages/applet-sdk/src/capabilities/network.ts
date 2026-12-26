// NetworkCapability — delegates network operations to the bridge adapter.

import type { BridgeAdapter } from '../adapter.js';

export interface NetworkRequestOptions {
  service: string;
  path: string;
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  query?: Record<string, string | number | boolean | Array<string | number | boolean>>;
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
  stream?: boolean;
}

export interface NetworkResponse<TBody = unknown> {
  status: number;
  headers: Record<string, string>;
  body: TBody;
}

export interface NetworkUploadOptions {
  service: string;
  path: string;
  filePath?: string;
  fileName?: string;
  body?: unknown;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

export interface NetworkUploadResult<TBody = unknown> {
  status: number;
  headers: Record<string, string>;
  body: TBody;
}

/**
 * Binary multipart upload from a sandbox file (typically one returned by
 * `file.pick`). The host reads the bytes and sends multipart/form-data, so the
 * content is not UTF-8 re-encoded.
 */
export interface NetworkBinaryUploadOptions {
  service: string;
  path: string;
  /** Sandbox-relative path of the file to upload. */
  filePath: string;
  /** OSS bucket id (maps to the multipart `bucket_id` field). */
  bucketId: string;
  visibility?: string;
  chatSessionId?: string;
  fileName?: string;
  mimeType?: string;
  timeoutMs?: number;
}

export type NetworkBinaryUploadResult<TBody = unknown> = NetworkUploadResult<TBody>;

export interface NetworkDownloadOptions {
  service: string;
  path: string;
  filePath?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

export interface NetworkDownloadResult<TBody = unknown> {
  status: number;
  headers: Record<string, string>;
  body?: TBody;
  file?: {
    path: string;
    sizeBytes: number;
  };
}

export interface NetworkAPI {
  request<TBody = unknown>(options: NetworkRequestOptions): Promise<NetworkResponse<TBody>>;
  upload<TBody = unknown>(options: NetworkUploadOptions): Promise<NetworkUploadResult<TBody>>;
  uploadBinary<TBody = unknown>(options: NetworkBinaryUploadOptions): Promise<NetworkBinaryUploadResult<TBody>>;
  download<TBody = unknown>(options: NetworkDownloadOptions): Promise<NetworkDownloadResult<TBody>>;
}

export function createNetworkAPI(adapter: BridgeAdapter): NetworkAPI {
  return {
    request<TBody = unknown>(options: NetworkRequestOptions): Promise<NetworkResponse<TBody>> {
      return adapter.invoke('network.request', options as unknown as Record<string, unknown>) as Promise<NetworkResponse<TBody>>;
    },
    upload<TBody = unknown>(options: NetworkUploadOptions): Promise<NetworkUploadResult<TBody>> {
      return adapter.invoke('network.upload', options as unknown as Record<string, unknown>) as Promise<NetworkUploadResult<TBody>>;
    },
    uploadBinary<TBody = unknown>(options: NetworkBinaryUploadOptions): Promise<NetworkBinaryUploadResult<TBody>> {
      return adapter.invoke('network.uploadBinary', options as unknown as Record<string, unknown>) as Promise<NetworkBinaryUploadResult<TBody>>;
    },
    download<TBody = unknown>(options: NetworkDownloadOptions): Promise<NetworkDownloadResult<TBody>> {
      return adapter.invoke('network.download', options as unknown as Record<string, unknown>) as Promise<NetworkDownloadResult<TBody>>;
    },
  };
}
