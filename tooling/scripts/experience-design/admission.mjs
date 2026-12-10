import { loadVerifiedExperienceContext } from './source-fence.mjs';
import { digestReviewResult, validateIndependentReviewDecision } from './validator.mjs';

export function evaluatePrototypeAdmission(result, decision, sourceInputs) {
  const context = loadVerifiedExperienceContext({ ...sourceInputs, kind: 'review', parsedResult: result });
  validateIndependentReviewDecision(result, decision, { context });
  const sourceFence = { ok: true, sourceHead: context.sourceHead, sourceBlobCount: context.sourceIndex.length };
  const blockedByUnproven = result.unproven.some((entry) =>
    entry.requiredFor.some((stage) => ['review', 'high-fidelity'].includes(stage)));
  return {
    admitted: result.verdict === 'NO_BLOCKING_FINDING'
      && decision.decision === 'accepted' && !blockedByUnproven,
    resultDigest: digestReviewResult(result),
    sourceFence,
  };
}
