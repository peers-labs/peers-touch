import { bootSurfaceHtml } from './bootSurface';

/** A document preview of the actual pre-React presentation, without boot scripts. */
export function AuthBootPreview({ iconUrl, theme }: { iconUrl: string; theme: 'light' | 'dark' }) {
  return <iframe title="Desktop startup" width="100%" height="100%" frameBorder="0"
    sandbox="allow-same-origin"
    srcDoc={`<!doctype html><html data-theme="${theme}"><body>${bootSurfaceHtml(iconUrl)}</body></html>`} />;
}
