import { convertFileSrc, isTauri } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { useEffect, useRef, useState, type RefObject } from 'react';

interface NativeFileDropOptions {
  targetRef: RefObject<HTMLElement | null>;
  disabled?: boolean;
  getInputScope: () => string;
  onFiles: (files: File[]) => void;
  onError: () => void;
  onDraggingChange?: (dragging: boolean) => void;
}

/** Tauri grants asset access to the original OS-dropped paths before emitting. */
async function readDroppedFiles(paths: string[]): Promise<File[]> {
  return Promise.all(paths.map(async path => {
    const response = await fetch(convertFileSrc(path));
    if (!response.ok) throw new Error('native_file_drop_read_failed');
    const blob = await response.blob();
    return new File([blob], path.split(/[\\/]/).pop() || 'Attachment', { type: blob.type });
  }));
}

/** View-bound OS input only; each existing draft owner still stages its files. */
export function useNativeFileDrop(options: NativeFileDropOptions): boolean {
  const latest = useRef(options);
  latest.current = options;
  const [reads, setReads] = useState({ scope: '', count: 0 });
  const { targetRef } = options;

  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    void getCurrentWebview().onDragDropEvent(event => {
      if (!active) return;
      const current = latest.current;
      const payload = event.payload;
      if (payload.type === 'leave') {
        current.onDraggingChange?.(false);
        return;
      }
      const x = payload.position.x / window.devicePixelRatio;
      const y = payload.position.y / window.devicePixelRatio;
      const hit = document.elementFromPoint(x, y);
      const target = targetRef.current;
      const inside = !current.disabled && !!target && !!hit && target.contains(hit);
      current.onDraggingChange?.(payload.type !== 'drop' && inside);
      if (payload.type !== 'drop' || !inside || !payload.paths.length) return;
      const scope = current.getInputScope();
      const retained = () => active && !latest.current.disabled
        && latest.current.getInputScope() === scope;
      setReads(previous => ({
        scope, count: previous.scope === scope ? previous.count + 1 : 1,
      }));
      void readDroppedFiles(payload.paths)
        .then(files => { if (retained()) latest.current.onFiles(files); })
        .catch(() => { if (retained()) latest.current.onError(); })
        .finally(() => {
          if (active) setReads(previous => previous.scope === scope
            ? { scope, count: Math.max(0, previous.count - 1) } : previous);
        });
    }).then(stop => {
      if (active) unlisten = stop;
      else stop();
    }).catch(() => { if (active) latest.current.onError(); });
    return () => {
      active = false;
      unlisten?.();
    };
  }, [targetRef]);

  return reads.scope === options.getInputScope() && reads.count > 0;
}
