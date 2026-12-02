/** Omnibox input stays empty on a new tab. Resolve only after the user navigates. */
export function resolveBrowserAddress(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (value === 'about:blank') return value;
  if (/^https?:\/\//i.test(value)) {
    try { return new URL(value).href; } catch { return null; }
  }
  const local = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\])(?=[:/]|$)/i.test(value);
  const hostname = /^[a-z\d](?:[a-z\d.-]*\.)[a-z\d-]+(?::\d+)?(?:[/?#]|$)/i.test(value);
  if (!local && !hostname && /^[a-z][a-z\d+.-]*:/i.test(value)) return null;
  if (!/\s/.test(value) && (local || hostname)) {
    try { return new URL(`${local ? 'http' : 'https'}://${value}`).href; } catch { return null; }
  }
  return `https://www.google.com/search?q=${encodeURIComponent(value)}`;
}
