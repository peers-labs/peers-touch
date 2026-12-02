import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { containedFile, reject } from './ui-surface-source.mjs';

export const DESIGN_PHILOSOPHY = 'docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md';

function validateRefs(refs) {
  if (!Array.isArray(refs) || refs.length === 0 || !refs.includes(DESIGN_PHILOSOPHY)
    || new Set(refs).size !== refs.length
    || refs.some(ref => typeof ref !== 'string' || !ref.startsWith('docs/') || !ref.endsWith('.md'))) {
    reject('UI_SURFACE_PHILOSOPHY_INVALID', 'include the canonical design philosophy and relevant document refs');
  }
}

export function philosophySourceDigest(root, refs) {
  validateRefs(refs);
  const sources = [...refs].sort().map(ref => [ref, createHash('sha256')
    .update(fs.readFileSync(containedFile(root, ref))).digest('hex')]);
  return createHash('sha256').update(JSON.stringify(sources)).digest('hex');
}

export function validatePhilosophyReview(root, review, { current = true } = {}) {
  if (!review || typeof review !== 'object' || Array.isArray(review)
    || Object.keys(review).sort().join(',') !== 'judgment,refs,sourceDigest'
    || typeof review.judgment !== 'string' || !review.judgment.trim()
    || !/^[a-f0-9]{64}$/.test(review.sourceDigest)) {
    reject('UI_SURFACE_PHILOSOPHY_INVALID', 'Agent admission requires a recorded judgment and philosophy snapshot');
  }
  validateRefs(review.refs);
  if (current && philosophySourceDigest(root, review.refs) !== review.sourceDigest) {
    reject('UI_SURFACE_PHILOSOPHY_STALE', 'review the current design philosophy before admitting this target');
  }
}

export function philosophyReviewCurrent(root, confirmation) {
  if (!confirmation?.by.startsWith('agent:')) return true;
  try {
    validatePhilosophyReview(root, confirmation.philosophyReview);
    return true;
  } catch {
    return false;
  }
}
