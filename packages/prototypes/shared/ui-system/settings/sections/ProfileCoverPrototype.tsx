import { useEffect, useRef, useState } from 'react';
import { ProfileCoverSurface } from '@peers-touch/ui-composite/profile';

/** Local file reading is fixture wiring; the cover and picker are shared. */
export function ProfileCoverPrototype({ editLabel, progressLabel, onError }: {
  editLabel: string;
  progressLabel: (percent: number) => string;
  onError: () => void;
}) {
  const [src, setSrc] = useState<string>();
  const [pendingUrl, setPendingUrl] = useState<string>();
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const timerRef = useRef<number | undefined>(undefined);
  useEffect(() => () => {
    window.clearTimeout(timerRef.current);
  }, []);
  const onFiles = (files: readonly File[]) => {
      const file = files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const url = String(reader.result);
        setPendingUrl(url);
        setUploading(true);
        setProgress(.5);
        timerRef.current = window.setTimeout(() => {
          setSrc(url);
          setPendingUrl(undefined);
          setUploading(false);
          setProgress(1);
        }, 800);
      };
      reader.onerror = onError;
      reader.readAsDataURL(file);
  };
  return <ProfileCoverSurface src={src} pendingUrl={pendingUrl} uploading={uploading}
    progress={progress} editLabel={editLabel} progressLabel={progressLabel(Math.round(progress * 100))}
    onFiles={onFiles} />;
}
