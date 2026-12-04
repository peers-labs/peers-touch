import { ComputerUseSurfaceHost } from './ComputerUseSurfaceHost';

/** This renderer borrows the authenticated native session and installs no App runtime. */
export function ComputerUseWindowEntry() {
  const sessionRef = new URLSearchParams(window.location.search).get('session') || undefined;
  return <ComputerUseSurfaceHost sessionRef={sessionRef} />;
}
