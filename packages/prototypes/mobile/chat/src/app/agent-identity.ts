/** Sample object identity only; also works on the LAN HTTP preview origin. */
let sequence = 0;
export function prototypeAgentId(prefix: string) {
  const value = globalThis.crypto?.randomUUID?.()
    ?? `${Date.now().toString(36)}-${(++sequence).toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${value}`;
}
