/** One byte budget/cache for original assembly and common-input admission. */
import type { ArtifactRef, PrototypeSearchReplay } from './search-replay.types';
import { artifactRefSchema, checkInputBudget, ensure } from './search-replay-schema';
import { decodeSearchTransport } from './search-replay-transport';

export type ReplayJson = Record<string, unknown>;
export const artifactKey = (ref: ArtifactRef) => JSON.stringify([
  ref.workspaceId, ref.gateId, ref.runId, ref.path, ref.sha256, ref.mediaType,
]);
export async function artifactDigest(bytes: Uint8Array<ArrayBuffer>) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map(value => value.toString(16).padStart(2, '0')).join('');
}
export class ReplayArtifacts {
  private readonly cache = new Map<string, { format: string; value: ReplayJson }>();
  private totalBytes = 0;
  readonly verified: PrototypeSearchReplay['integrity']['verifiedArtifacts'] = [];

  constructor(
    private readonly reportRef: ArtifactRef,
    private readonly read: (ref: ArtifactRef) => Promise<Uint8Array<ArrayBuffer>>,
    private readonly declared?: PrototypeSearchReplay['integrity']['verifiedArtifacts'],
  ) { artifactRefSchema(reportRef, 'original report reference'); }

  load = async (ref: ArtifactRef, format: 'transport' | 'report' = 'transport'): Promise<ReplayJson> => {
    artifactRefSchema(ref, 'original artifact reference');
    ensure(ref.workspaceId === this.reportRef.workspaceId && ref.gateId === this.reportRef.gateId
      && ref.runId === this.reportRef.runId && ref.mediaType === 'application/json'
      && (!this.declared || this.declared.some(item =>
        artifactKey(item.ref) === artifactKey(ref) && item.sha256 === ref.sha256)),
    'WRONG_COMMON_ARTIFACT_SCOPE', ref.path);
    const key = artifactKey(ref);
    const cached = this.cache.get(key);
    if (cached) {
      ensure(cached.format === format, 'WRONG_ARTIFACT_FORMAT', ref.path);
      return cached.value;
    }
    const bytes = (await this.read(ref)).slice();
    this.totalBytes += bytes.byteLength;
    ensure(bytes.byteLength <= 8 * 1024 * 1024 && this.totalBytes <= 32 * 1024 * 1024,
      'OVER_BUDGET', 'common artifacts');
    ensure(await artifactDigest(bytes) === ref.sha256, 'COMMON_ARTIFACT_DIGEST_MISMATCH', ref.path);
    const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    checkInputBudget(parsed);
    const value = format === 'transport' ? decodeSearchTransport(parsed) : parsed;
    ensure(value && typeof value === 'object' && !Array.isArray(value),
      'INVALID_ORIGINAL_ARTIFACT', ref.path);
    const data = value as ReplayJson;
    this.cache.set(key, { format, value: data });
    this.verified.push({ ref: structuredClone(ref), sha256: ref.sha256 });
    return data;
  };
}
