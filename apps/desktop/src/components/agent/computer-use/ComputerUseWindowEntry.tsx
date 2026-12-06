import { ComputerUseSurfaceHost } from './ComputerUseSurfaceHost';

/** This renderer borrows the authenticated native session and installs no App runtime. */
export function ComputerUseWindowEntry() {
  const query = new URLSearchParams(window.location.search);
  const sessionRef = query.get('session') || undefined;
  return <ComputerUseSurfaceHost sessionRef={sessionRef}
    presentation={query.get('view') === 'mirror' ? 'mirror' : 'floating'} />;
}
