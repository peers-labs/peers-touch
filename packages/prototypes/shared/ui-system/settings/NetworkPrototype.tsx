import { useEffect, useState } from 'react';
import { NetworkSurface } from '@peers-touch/ui-composite/network';
import { usePrefs } from '../prefs';
import { networkPreview } from './network-preview';

export function NetworkPrototype() {
  const { locale } = usePrefs();
  const demo = new URLSearchParams(location.search).get('networkDemo') ?? 'ready';
  const [phase, setPhase] = useState(demo === 'recovery' ? 'stale' : demo);
  useEffect(() => {
    if (demo !== 'recovery') return;
    const timer = setTimeout(() => setPhase('ready'), 1800);
    return () => clearTimeout(timer);
  }, [demo]);
  return <NetworkSurface model={networkPreview(phase)} locale={locale} />;
}
