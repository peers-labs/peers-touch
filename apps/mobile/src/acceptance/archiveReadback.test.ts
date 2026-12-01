import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { sanitizeArchiveReadback } from './projection';
import {
  messagingAcceptanceArchiveObservation,
  type MessagingArchiveReadback,
  type MessagingArchivePendingEngine,
} from '../services/mobileCommands';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

function readback(): MessagingArchiveReadback {
  return {
    profileId: 'profile', stationPeerId: 'station', actorPtid: 'actor', deviceId: 'replacement',
    capturePhase: 'after_restore_commit_before_activate',
    rows: {
      conversationId: 'conversation',
      authorityHead: { eventSequence: 4, eventHash: '07'.repeat(32) },
      messages: [{
        eventId: 'reply-event', messageId: 'reply-message', eventSequence: 3,
        eventHash: '06'.repeat(32), committedAtUnixMs: 2000,
        senderPtid: 'actor', senderDeviceId: 'original-device',
        originalPlaintextSha256: '01'.repeat(32), editedTextSha256: '02'.repeat(32),
        editedAtUnixMs: 3000, replyToMessageId: 'original-message',
        threadRootMessageId: 'original-message', retracted: false, hiddenForActor: false,
      }],
    },
  };
}

describe('bounded native archive readback', () => {
  it('exports only the native pending scope without session, secrets or live-worker status', () => {
    const native: MessagingArchivePendingEngine = {
      profileId: 'profile', stationPeerId: 'station', stationOrigin: 'https://station.test',
      actorPtid: 'actor', deviceId: 'replacement',
      capturePhase: 'pending_engine_before_restore', activationGeneration: 1,
      deviceEnrolled: false,
    };
    const polluted = { ...native, sessionId: 'never-export', phrase: 'never-export', active: false };
    expect(sanitizeArchiveReadback(polluted)).toEqual(native);
    expect(JSON.stringify(sanitizeArchiveReadback(polluted))).not.toContain('never-export');
  });

  it('preserves independent hashes, identity and links without exporting extra native fields', () => {
    const native = readback();
    const polluted = { ...native, storageKey: 'never-export', phrase: 'never-export' };
    expect(sanitizeArchiveReadback(polluted)).toEqual(native);
    expect(JSON.stringify(sanitizeArchiveReadback(polluted))).not.toContain('never-export');
    expect(sanitizeArchiveReadback(null)).toBeNull();
  });

  it.each([
    'editedTextSha256', 'editedAtUnixMs', 'replyToMessageId', 'threadRootMessageId',
    'originalPlaintextSha256', 'eventId', 'messageId', 'eventSequence',
    'eventHash', 'committedAtUnixMs',
    'senderPtid', 'senderDeviceId',
  ])('does not erase the counterexample when %s is lost', (field) => {
    const native = readback();
    const lost = structuredClone(native);
    Reflect.deleteProperty(lost.rows.messages[0], field);
    expect(sanitizeArchiveReadback(lost)).not.toEqual(sanitizeArchiveReadback(native));
  });

  it('retains a real authority-head hash difference independently of the message hash', () => {
    const native = readback();
    const changed = structuredClone(native);
    changed.rows.authorityHead.eventHash = '08'.repeat(32);
    expect(sanitizeArchiveReadback(changed)).not.toEqual(sanitizeArchiveReadback(native));
  });

  it('uses the registered cfg command, without waking or querying live messages', async () => {
    invoke.mockResolvedValue(null);
    const input = {
      stationPeerId: 'station', actorPtid: 'actor', sessionId: 'session', lifecycleGeneration: 1,
      action: 'arm' as const,
      selection: { conversationId: 'conversation', messageIds: ['reply-message'] },
    };
    await messagingAcceptanceArchiveObservation(input);
    expect(invoke.mock.calls).toEqual([['messaging_acceptance_archive_observation', { input }]]);
  });

  it('derives native scope from the authenticated app instead of caller-supplied identities', async () => {
    const source = ts.createSourceFile('actions.ts', readFileSync(
      new URL('./actions.ts', import.meta.url), 'utf8',
    ), ts.ScriptTarget.Latest, true);
    const callbacks: ts.Node[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isPropertyAssignment(node) && ts.isStringLiteral(node.name)
        && node.name.text === 'recovery.archive.observation') callbacks.push(node.initializer);
      ts.forEachChild(node, visit);
    };
    visit(source);
    expect(callbacks).toHaveLength(1);
    const account = {
      stationPeerId: 'authenticated-station', actorPtid: 'authenticated-actor',
      sessionId: 'authenticated-session', lifecycleGeneration: 3, deviceId: 'native-device',
    };
    const observation = vi.fn(async () => null);
    const code = ts.transpileModule(`return (${callbacks[0].getText(source)});`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const action = new Function(
      'requireBackupAccount', 'messagingAcceptanceArchiveObservation', 'sanitizeArchiveReadback', code,
    )(() => account, observation, sanitizeArchiveReadback);
    const selection = { conversationId: 'conversation', messageIds: ['reply-message'] };
    await expect(action({
      action: 'source', selection, stationPeerId: 'forged-station',
      actorPtid: 'forged-actor', sessionId: 'forged-session', lifecycleGeneration: 99,
      profileId: 'forged-profile', deviceId: 'forged-device',
    })).resolves.toBeNull();
    expect(observation).toHaveBeenCalledWith({
      stationPeerId: account.stationPeerId, actorPtid: account.actorPtid,
      sessionId: account.sessionId, lifecycleGeneration: account.lifecycleGeneration,
      action: 'source', selection,
    });
  });

  it('keeps the source baseline phase distinct from the captured restore phase', () => {
    const source = { ...readback(), capturePhase: 'source_persisted_before_backup' as const };
    expect(sanitizeArchiveReadback(source)?.capturePhase).toBe('source_persisted_before_backup');
    expect(sanitizeArchiveReadback(source)).not.toEqual(sanitizeArchiveReadback(readback()));
  });

  it.each(['cancel', 'submit', 'foreign-error', 'scope-change', 'runtime-change'])(
    'qualifies only typed cancellation without mutation (%s)',
    async (scenario) => {
      const source = ts.createSourceFile('actions.ts', readFileSync(
        new URL('./actions.ts', import.meta.url), 'utf8',
      ), ts.ScriptTarget.Latest, true);
      let callback: ts.Node | undefined;
      let errorCode: ts.Node | undefined;
      const visit = (node: ts.Node) => {
        if (ts.isPropertyAssignment(node) && ts.isStringLiteral(node.name)
          && node.name.text === 'recovery.nativeInput.cancelProbe') callback = node.initializer;
        if (ts.isFunctionDeclaration(node) && node.name?.text === 'mobileErrorCode') errorCode = node;
        ts.forEachChild(node, visit);
      };
      visit(source);
      expect(callback).toBeDefined();
      expect(errorCode).toBeDefined();
      const account = {
        stationPeerId: 'station', actorPtid: 'actor', sessionId: 'private-session',
        lifecycleGeneration: 7, deviceId: 'device',
      };
      const scope = vi.fn().mockReturnValueOnce(account).mockReturnValue(
        scenario === 'scope-change' ? { ...account, sessionId: 'replacement-session' } : account,
      );
      const status = vi.fn().mockResolvedValueOnce({ engineGeneration: 4 })
        .mockResolvedValue({ engineGeneration: scenario === 'runtime-change' ? 5 : 4 });
      const recover = vi.fn(async () => {
        if (scenario === 'submit') return {};
        throw { code: scenario === 'foreign-error' ? 'MOBILE_OTHER_ERROR' : 'MOBILE_SECURE_INPUT_CANCELLED' };
      });
      const code = ts.transpileModule(
        `${errorCode!.getText(source)}\nreturn (${callback!.getText(source)});`,
        { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
      ).outputText;
      const action = new Function(
        'requireBackupAccount', 'messagingStatus', 'messagingRecoverIdentity', code,
      )(scope, status, recover);
      if (scenario === 'cancel') {
        const result = await action();
        expect(result).toEqual({ cancelled: true, errorCode: 'MOBILE_SECURE_INPUT_CANCELLED' });
        expect(JSON.stringify(result)).not.toContain(account.sessionId);
      } else {
        await expect(action()).rejects.toBeDefined();
      }
      expect(recover).toHaveBeenCalledExactlyOnceWith(account);
    },
  );

  it('captures after the canonical commit and before activate, with no normal-build handler', () => {
    const lifecycle = readFileSync(new URL('../../src-tauri/src/messaging/lifecycle.rs', import.meta.url), 'utf8');
    const recovery = lifecycle.slice(lifecycle.indexOf('pub fn recover_fresh_install_identity'));
    const committed = recovery.indexOf('.replace_fresh_install_identity(');
    const capture = recovery.indexOf('observation.capture(current.engine.store())');
    const finalActivate = recovery.indexOf('self.activate(', capture);
    expect(committed).toBeGreaterThan(0);
    expect(capture).toBeGreaterThan(committed);
    expect(finalActivate).toBeGreaterThan(capture);
    const handlers = readFileSync(new URL('../../src-tauri/src/commands/mod.rs', import.meta.url), 'utf8');
    const [normal, acceptance] = handlers.split('#[cfg(feature = "acceptance-harness")]\npub fn handlers');
    expect(normal).not.toContain('messaging_acceptance_archive_observation');
    expect(acceptance).toContain('messaging_acceptance_archive_observation');
  });
});
