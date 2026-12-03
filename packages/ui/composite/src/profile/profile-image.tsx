import { useEffect, useState, type CSSProperties } from 'react';

export function usePrefersReducedMotion(): boolean {
  const query = '(prefers-reduced-motion: reduce)';
  const [reduced, setReduced] = useState(
    () => typeof window !== 'undefined' && window.matchMedia?.(query)?.matches === true,
  );
  useEffect(() => {
    const media = window.matchMedia(query);
    const onChange = () => setReduced(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

/** Local preview revealed by real upload progress inside the owner's frame. */
export function OptimisticImageLayer({ url, progress, radius, reducedMotion }: {
  url: string;
  progress: number;
  radius: number;
  reducedMotion: boolean;
}) {
  const fraction = Math.max(0, Math.min(1, progress));
  const imageStyle: CSSProperties = {
    position: 'absolute', inset: 0, width: '100%', height: '100%',
    objectFit: 'cover', borderRadius: radius,
  };
  if (reducedMotion) {
    return <img src={url} alt="" aria-hidden style={imageStyle} />;
  }
  return (
    <>
      <img src={url} alt="" aria-hidden
        style={{ ...imageStyle, filter: 'blur(10px) saturate(0.9)', transform: 'scale(1.1)', opacity: 0.92 }} />
      <img src={url} alt="" aria-hidden style={{
        ...imageStyle,
        clipPath: `inset(${((1 - fraction) * 100).toFixed(2)}% 0 0 0)`,
        transition: 'clip-path 0.2s linear',
      }} />
    </>
  );
}
