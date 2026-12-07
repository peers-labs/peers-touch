/** JSON-safe projection of the original uint64 revision; never round it. */
export type ToolDecisionRevision = number | string;

export function readToolDecisionRevision(value: unknown): ToolDecisionRevision | undefined {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
  }
  if (typeof value !== 'bigint' && (typeof value !== 'string' || !/^(0|[1-9]\d*)$/.test(value))) {
    return undefined;
  }
  const revision = BigInt(value);
  if (revision < 0n || revision > 18446744073709551615n) return undefined;
  return revision <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(revision) : String(revision);
}
