/**
 * Security boundary for embedded `web-spa` applets.
 *
 * A web-spa entry is an absolute URL loaded in a native child webview. Only
 * `https:` is accepted for arbitrary hosts; plain `http:` is limited to
 * loopback / private / link-local station endpoints and mDNS/internal names
 * (the trusted station intranet). `file:`, `javascript:`, `data:` and other
 * schemes are rejected outright, as are URLs carrying credentials.
 *
 * The same predicate backs manifest parsing (`schema.ts`) and the runtime
 * renderer (`WebRenderer`), so an entry that parses can never reach the
 * webview with a scheme the host did not accept.
 */

const PRIVATE_IPV4_PATTERNS: ReadonlyArray<RegExp> = [
  /^127\./, // loopback 127.0.0.0/8
  /^10\./, // 10.0.0.0/8
  /^192\.168\./, // 192.168.0.0/16
  /^169\.254\./, // link-local 169.254.0.0/16
  /^172\.(1[6-9]|2\d|3[0-1])\./, // 172.16.0.0/12
];

const TRUSTED_HOST_SUFFIXES = ['.local', '.internal'] as const;

/** Whether a hostname (without port) is a trusted intranet endpoint. */
export function isTrustedIntranetHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host === '::1' || host === 'ip6-localhost') return true;

  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    return PRIVATE_IPV4_PATTERNS.some((pattern) => pattern.test(`${host}.`));
  }

  // IPv6 unique-local (fc00::/7) and link-local (fe80::/10).
  if (host.includes(':')) {
    const lower = host.toLowerCase();
    return lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80');
  }

  return TRUSTED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

/**
 * Parse and validate a web-spa entry URL. Returns the normalized URL when
 * allowed, otherwise `null`.
 */
export function parseAllowedWebSpaUrl(entry: string): URL | null {
  if (typeof entry !== 'string') return null;
  const trimmed = entry.trim();
  if (trimmed.length === 0) return null;

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }

  if (url.username || url.password) return null;

  if (url.protocol === 'https:') return url;
  if (url.protocol === 'http:' && isTrustedIntranetHost(url.hostname)) return url;
  return null;
}

/** Boolean predicate used by manifest validation and the renderer. */
export function isAllowedWebSpaUrl(entry: string): boolean {
  return parseAllowedWebSpaUrl(entry) !== null;
}
