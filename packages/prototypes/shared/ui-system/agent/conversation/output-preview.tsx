/**
 * Shared artifact preview body and export actions.
 *
 * The same presentation is used by the inline Dialog fallback and the
 * Trae-style right Workbench OutputDock, so media/document rendering and
 * download semantics have one source of truth.
 */
import {
  Alert, AudioPlayer, DiagramPreview, Image, VideoPlayer,
} from '@peers-touch/ui';
import type { OutputView } from './types';
import { OutputDocumentReader } from './OutputDocumentReader';
import { exportOriginalArtifact, originalArtifactSHA } from '@peers-touch/client-chat-core/original-artifact';
import { outputOriginals } from './output-originals';

/** Resolve a directly openable URL for the artifact (blob for inline bodies). */
export async function resolveOutputHref(output: OutputView): Promise<string | undefined> {
  if (output.body === undefined) return output.resource.source || undefined;
  const bytes = new TextEncoder().encode(output.body);
  const original = outputOriginals(output);
  return URL.createObjectURL(original.bundle
    ? await exportOriginalArtifact(bytes, BigInt(bytes.length), await originalArtifactSHA(bytes), output.mime, original.bundle, original.resources)
    : new Blob([output.body], { type: output.mime }));
}

function triggerAnchorDownload(href: string, filename: string): void {
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = filename;
  anchor.rel = 'noopener noreferrer';
  anchor.click();
}

/** Download the artifact, preserving original bundle packaging when present. */
export async function downloadOutput(output: OutputView): Promise<void> {
  if (output.body !== undefined) {
    const bytes = new TextEncoder().encode(output.body);
    const original = outputOriginals(output);
    const href = URL.createObjectURL(original.bundle
      ? await exportOriginalArtifact(bytes, BigInt(bytes.length), await originalArtifactSHA(bytes), output.mime, original.bundle, original.resources)
      : new Blob([output.body], { type: output.mime }));
    triggerAnchorDownload(href, original.bundle ? `${output.name}.zip` : output.name);
    window.setTimeout(() => URL.revokeObjectURL(href), 0);
    return;
  }

  // Remote fixture resources ignore the download attribute cross-origin; pull
  // them into a same-origin blob so the browser saves instead of navigating the
  // prototype away. Fall back to a new tab when CORS blocks the fetch.
  const source = output.resource.source;
  if (!source) return;
  try {
    const response = await fetch(source);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    const href = URL.createObjectURL(blob);
    triggerAnchorDownload(href, output.name);
    window.setTimeout(() => URL.revokeObjectURL(href), 0);
  } catch {
    window.open(source, '_blank', 'noopener');
  }
}

/** Open the raw artifact in a new browser tab/window (Trae external-open). */
export async function openOutputExternally(output: OutputView): Promise<void> {
  const href = await resolveOutputHref(output);
  if (!href) return;
  const opened = window.open(href, '_blank', 'noopener');
  // Blob URLs are owned by this document; revoke after the new tab consumes it.
  if (output.body !== undefined) window.setTimeout(() => URL.revokeObjectURL(href), 60_000);
  if (!opened) {
    // Popup blockers can reject window.open; fall back to a navigable anchor.
    const anchor = document.createElement('a');
    anchor.href = href; anchor.target = '_blank'; anchor.rel = 'noopener noreferrer';
    anchor.click();
  }
}

export function OutputBody({ output }: { output: OutputView }) {
  switch (output.presentation) {
    case 'image':
      return <Image resource={output.resource} preview previewLabel="放大图片" loadingLabel="正在加载图片" />;
    case 'audio':
      return <AudioPlayer resource={output.resource} label="播放音频示例" />;
    case 'video':
      return <VideoPlayer resource={output.resource} label="播放视频示例" />;
    case 'html':
    case 'markdown':
      return <OutputDocumentReader key={output.id} output={output} />;
    case 'diagram':
      return <DiagramPreview source={output.body ?? ''} label="执行与产出流程" />;
    case 'code':
    case 'data':
    case 'text':
      return <OutputDocumentReader key={output.id} output={output} />;
    case 'download':
      return <Alert variant="inline" tone="info"
        title={output.mime === 'application/pdf' ? 'PDF 文件可下载后查看' : '此类型提供文件下载'}
        description="这里没有内置预览；文件内容和类型保持原样。" />;
  }
}
