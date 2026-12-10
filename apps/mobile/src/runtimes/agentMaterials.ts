import { create } from '@bufbuild/protobuf';
import type { MobileAuthSession } from '../features/auth/authSession';
import { AgentMaterialDraftSchema, type AgentDraftPayload } from '../gen/proto/domain/mobile/reliability_pb';
import { agentMaterialPort, type AgentMaterialPort, type AgentPickerCapability } from '../services/agentMaterials';
import { readableErrorMessage } from '../utils/errorMessage';
import type { createAgentDrafts } from './agentDrafts';

interface MaterialOwner {
  active(): { session: MobileAuthSession; generation: number };
  current(generation: number): boolean;
  drafts: ReturnType<typeof createAgentDrafts>;
  report(error: unknown): void;
}
const target = (draft: AgentDraftPayload) => draft.queueEdit?.originalEntry?.queueEntryId ?? '';
const editor = (draft: AgentDraftPayload, entry: string) => {
  if (target(draft) !== entry) throw new Error('mobile.agent.materialEditorChanged');
  const value = entry ? draft.queueEdit : draft;
  if (!value?.requestSnapshot) throw new Error('mobile.agent.draftNotLoaded');
  return value;
};
const supported = (mime: string) => ['image/png', 'image/jpeg', 'application/pdf', 'text/plain'].includes(mime);

/** Upload state is part of the original encrypted draft, with a captured editor. */
export function createAgentMaterials(owner: MaterialOwner, port: AgentMaterialPort = agentMaterialPort) {
  const inFlight = new Set<string>();
  const context = (conversation: string) => {
    const active = owner.active();
    const draft = owner.drafts.get(conversation);
    if (!draft) throw new Error('mobile.agent.draftNotLoaded');
    return { ...active, conversation, entry: target(draft) };
  };
  const valid = (active: ReturnType<typeof context>) => owner.current(active.generation)
    && !!owner.drafts.get(active.conversation) && target(owner.drafts.get(active.conversation)!) === active.entry;
  const change = async (active: ReturnType<typeof context>, mutate: (value: ReturnType<typeof editor>) => void) => {
    if (!valid(active)) throw new Error('mobile.agent.scopeSuperseded');
    await owner.drafts.edit(active.conversation, draft => mutate(editor(draft, active.entry)));
    if (!valid(active)) throw new Error('mobile.agent.scopeSuperseded');
  };
  const discard = async (active: ReturnType<typeof context>, handle: string) => {
    try { await port.discard(active.session, active.conversation, handle); }
    catch (error) { if (owner.current(active.generation)) owner.report(error); }
  };
  async function transfer(active: ReturnType<typeof context>, handle: string) {
    const key = JSON.stringify([active.generation, active.conversation, active.entry, handle]);
    if (inFlight.has(key)) return;
    const draft = owner.drafts.get(active.conversation);
    const stage = draft && editor(draft, active.entry).materials.find(item => item.handle === handle);
    if (!stage || stage.state === 'ready') return;
    if (!supported(stage.mimeType) || stage.sizeBytes > 10n * 1024n * 1024n) throw new Error('mobile.agent.materialUnsupported');
    inFlight.add(key);
    try {
      // A process may have died before invoke or after remote acceptance. Both
      // use resolve; there is never a second dispatch for an uncertain source.
      const operation = stage.state === 'staged' || stage.state === 'failed' ? 'upload' : 'resolve';
      await change(active, value => {
        const item = value.materials.find(item => item.handle === handle)!;
        item.state = operation === 'upload' ? 'uploading' : 'unknown'; item.errorKey = '';
      });
      await owner.drafts.flush(active.conversation);
      if (!valid(active)) throw new Error('mobile.agent.scopeSuperseded');
      const result = await port.transfer(active.session, active.conversation, handle, operation);
      if (!valid(active)) {
        if (owner.current(active.generation)) await discard(active, handle);
        return;
      }
      const reference = result.reference;
      const checksum = `sha256:${Array.from(atob(stage.sha256Base64), char => char.charCodeAt(0).toString(16).padStart(2, '0')).join('')}`;
      if (result.state === 'ready' && (!reference || reference.attachmentId !== handle
        || reference.authorizationScope !== `conversation:${active.conversation}`
        || !reference.objectRef.startsWith('oss:') || reference.sizeBytes !== stage.sizeBytes
        || reference.mimeType !== stage.mimeType || reference.checksum !== checksum || !reference.expiresAt)) {
        throw new Error('mobile.agent.materialReceiptMismatch');
      }
      await change(active, value => {
        const item = value.materials.find(item => item.handle === handle);
        if (!item) return; // Explicit removal can finish while native uploads.
        item.state = result.state; item.errorKey = result.errorKey;
        if (reference && result.state === 'ready' && !value.requestSnapshot!.attachments.some(item => item.attachmentId === handle)) {
          value.requestSnapshot!.attachments.push(reference);
        }
      });
      if (result.state === 'ready' || !editor(owner.drafts.get(active.conversation)!, active.entry).materials.some(item => item.handle === handle)) {
        await discard(active, handle);
      }
      if (result.state === 'ready') owner.report(new Error(''));
    } catch (error) {
      if (valid(active)) {
        await change(active, value => {
          const item = value.materials.find(item => item.handle === handle);
          if (item) { item.state = 'unknown'; item.errorKey = readableErrorMessage(error, 'mobile.agent.materialUnknown'); }
        });
        owner.report(error);
      }
      throw error;
    } finally { inFlight.delete(key); }
  }
  return {
    async pick(conversation: string, capability: AgentPickerCapability) {
      const active = context(conversation);
      const result = await port.pick(active.session, capability);
      if (!valid(active)) {
        for (const item of result.items) await discard(active, item.handle);
        return;
      }
      if (result.outcome === 'cancelled') return;
      if (result.outcome !== 'selected') throw new Error(result.outcome === 'permission_required'
        ? 'mobile.agent.materialPermission' : 'mobile.agent.materialPickFailed');
      try {
        await change(active, value => {
          if (value.materials.length + result.items.length > 10) throw new Error('mobile.agent.materialCapacity');
          for (const item of result.items) value.materials.push(create(AgentMaterialDraftSchema, {
            handle: item.handle, filename: item.filename, mimeType: item.mimeType.split(';')[0].toLowerCase(),
            sizeBytes: BigInt(item.byteLength), sha256Base64: item.sha256Base64,
            state: supported(item.mimeType) ? 'staged' : 'failed',
            errorKey: supported(item.mimeType) ? '' : 'mobile.agent.materialUnsupported',
          }));
        });
      } catch (error) {
        for (const item of result.items) await discard(active, item.handle);
        throw error;
      }
      let failure: unknown;
      for (const item of result.items) if (supported(item.mimeType)) {
        try { await transfer(active, item.handle); }
        catch (error) { failure ??= error; }
      }
      if (failure) throw failure;
    },
    retry: (conversation: string, handle: string) => transfer(context(conversation), handle),
    async remove(conversation: string, handle: string) {
      const active = context(conversation);
      await change(active, value => {
        value.materials = value.materials.filter(item => item.handle !== handle);
        value.requestSnapshot!.attachments = value.requestSnapshot!.attachments.filter(item => item.attachmentId !== handle);
      });
      if (!inFlight.has(JSON.stringify([active.generation, conversation, active.entry, handle]))) await discard(active, handle);
    },
    async resolve(conversation: string) {
      const active = context(conversation);
      for (const item of [...editor(owner.drafts.get(conversation)!, active.entry).materials]) {
        if (item.state === 'uploading' || item.state === 'unknown' || item.state === 'staged') await transfer(active, item.handle);
      }
    },
    assertReady(conversation: string, queueEdit = false) {
      const draft = owner.drafts.get(conversation);
      const materials = queueEdit ? draft?.queueEdit?.materials : draft?.materials;
      if (materials?.some(item => item.state !== 'ready')) throw new Error('mobile.agent.materialNotReady');
    },
    async discardHandles(conversation: string, handles: string[]) {
      const active = context(conversation);
      for (const handle of handles) await discard(active, handle);
    },
  };
}
