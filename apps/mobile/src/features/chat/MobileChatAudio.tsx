import { useEffect, useRef, useState } from 'react';
import { loadChatAudioBlob } from '@peers-touch/client-chat-core';
import { useMobileI18n } from '../../app/mobileI18n';
import { useMobilePageDisposal } from '../../components/mobilePageLifetime';

interface AudioSource {
  readonly identity: string;
  readonly url: string;
}

export function MobileChatAudio({ identity, src, size, mimeType, className, label }: {
  readonly identity: string;
  readonly src: string;
  readonly size: number;
  readonly mimeType: string;
  readonly className?: string;
  readonly label?: string;
}) {
  const { t } = useMobileI18n();
  const [source, setSource] = useState<AudioSource | null>(null);
  const [failed, setFailed] = useState('');
  const loaded = useRef<AudioSource | null>(null);
  const native = src.startsWith('chat-file:') || /^https?:\/\/chat-file\.localhost\//.test(src);

  useEffect(() => {
    if (!native || loaded.current?.identity === identity) return;
    const abort = new AbortController();
    let active = true;
    setFailed('');
    void loadChatAudioBlob(src, size, mimeType, abort.signal).then(blob => {
      if (!active) return;
      const next = { identity, url: URL.createObjectURL(blob) };
      if (loaded.current) URL.revokeObjectURL(loaded.current.url);
      loaded.current = next;
      setSource(next);
    }).catch(() => {
      if (active && !abort.signal.aborted) setFailed(identity);
    });
    return () => {
      active = false;
      abort.abort();
    };
  }, [identity, src, size, mimeType, native]);

  useMobilePageDisposal(() => {
    if (loaded.current) URL.revokeObjectURL(loaded.current.url);
    loaded.current = null;
  });

  if (failed === identity) return <span role="status">{t('chat.attachment.previewUnavailable')}</span>;
  const playable = source?.identity === identity ? source.url : native ? undefined : src;
  return <audio className={className} src={playable} controls preload="metadata" aria-label={label} />;
}
