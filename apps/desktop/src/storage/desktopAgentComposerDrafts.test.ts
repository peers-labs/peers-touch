import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AgentAttachmentRefInput } from '../services/desktop_api';
import {
  buildAgentComposerDraftDocument,
  createAgentComposerDraftOwner,
  type AgentComposerDraftScope,
  type AgentComposerDraftTables,
  parseAgentAttachmentRef,
  parseAgentComposerDraftDocument,
} from './desktopAgentComposerDrafts';
import { createDesktopClientStorageRuntime, createDesktopAppStorageRuntime } from './desktopClientStorage';

const NOW = Date.UTC(2026, 10, 2, 12, 0, 0);

function makeRef(overrides: Partial<AgentAttachmentRefInput> = {}): AgentAttachmentRefInput {
  return {
    attachment_id: 'att-1',
    object_ref: 'oss://bucket/object-1',
    mime_type: 'application/pdf',
    size_bytes: 128,
    checksum: 'sha256:abc',
    filename: 'brief.pdf',
    authorization_scope: 'conversation',
    expires_at: '',
    extracted_content_ref: '',
    ...overrides,
  };
}

describe('parseAgentAttachmentRef', () => {
  it('retains exact source coordinates through save and reload of the original draft', () => {
    const source: NonNullable<AgentAttachmentRefInput['source']> = {
      workspace_relative_path: 'src/a.rs', source_sha256: 'a'.repeat(64),
      side: 'AGENT_ATTACHMENT_SOURCE_SIDE_BASE', source_revision: 'b'.repeat(40), start_line: 5, end_line: 7,
    };
    const ref = makeRef({ source });
    const document = buildAgentComposerDraftDocument({ texts: {}, attachments: { convA: [ref] } }, null, NOW);
    const restored = parseAgentComposerDraftDocument(JSON.parse(JSON.stringify(document)), NOW);
    expect(restored?.drafts.convA.attachments[0].source).toEqual(source);
  });
  it('accepts a complete unexpired ref', () => {
    const ref = parseAgentAttachmentRef(
      makeRef({ expires_at: new Date(NOW + 60_000).toISOString() }),
      NOW,
    );
    expect(ref?.attachment_id).toBe('att-1');
  });

  it('rejects missing or mistyped fields', () => {
    expect(parseAgentAttachmentRef(null, NOW)).toBeNull();
    expect(parseAgentAttachmentRef({ ...makeRef(), object_ref: 42 }, NOW)).toBeNull();
    expect(parseAgentAttachmentRef({ ...makeRef(), size_bytes: '8' }, NOW)).toBeNull();
    expect(parseAgentAttachmentRef({ ...makeRef(), size_bytes: -1 }, NOW)).toBeNull();
    const incomplete = makeRef() as Partial<AgentAttachmentRefInput>;
    delete incomplete.checksum;
    expect(parseAgentAttachmentRef(incomplete, NOW)).toBeNull();
  });

  it('drops expired grants but keeps unparseable expiry strings', () => {
    const expired = parseAgentAttachmentRef(
      makeRef({ expires_at: new Date(NOW - 1_000).toISOString() }),
      NOW,
    );
    expect(expired).toBeNull();
    const weird = parseAgentAttachmentRef(makeRef({ expires_at: 'not-a-date' }), NOW);
    expect(weird?.attachment_id).toBe('att-1');
  });
});

describe('parseAgentComposerDraftDocument', () => {
  it('rejects foreign schemas and non-objects', () => {
    expect(parseAgentComposerDraftDocument(null)).toBeNull();
    expect(parseAgentComposerDraftDocument('{}')).toBeNull();
    expect(parseAgentComposerDraftDocument({ schema: 2, drafts: {} })).toBeNull();
    expect(parseAgentComposerDraftDocument({ schema: 1, drafts: [] })).toBeNull();
  });

  it('drops bad entries and individual bad refs while keeping the rest', () => {
    const parsed = parseAgentComposerDraftDocument({
      schema: 1,
      drafts: {
        good: {
          text: 'hello',
          attachments: [makeRef(), { ...makeRef(), object_ref: 1 }],
          updatedAt: NOW,
        },
        empty: { text: '', attachments: [], updatedAt: NOW },
        badText: { text: 1, attachments: [], updatedAt: NOW },
        badTime: { text: 'x', attachments: [], updatedAt: 'yesterday' },
      },
    }, NOW);
    expect(parsed?.drafts.good?.text).toBe('hello');
    expect(parsed?.drafts.good?.attachments).toHaveLength(1);
    expect(parsed?.drafts.empty).toBeUndefined();
    expect(parsed?.drafts.badText).toBeUndefined();
    expect(parsed?.drafts.badTime).toBeUndefined();
  });

  it('drops oversized draft text', () => {
    const parsed = parseAgentComposerDraftDocument({
      schema: 1,
      drafts: {
        large: { text: 'x'.repeat(16 * 1024 + 1), attachments: [], updatedAt: NOW },
      },
    }, NOW);
    expect(parsed?.drafts.large).toBeUndefined();
  });
});

describe('buildAgentComposerDraftDocument', () => {
  it('returns null when both tables are empty', () => {
    expect(buildAgentComposerDraftDocument({ texts: {}, attachments: {} }, null, NOW))
      .toBeNull();
  });

  it('builds one entry per session key from text and attachment tables', () => {
    const document = buildAgentComposerDraftDocument({
      texts: { convA: 'question' },
      attachments: { convB: [makeRef({ attachment_id: 'att-2' })] },
    }, null, NOW);
    expect(document?.schema).toBe(1);
    expect(document?.drafts.convA).toEqual({
      text: 'question',
      attachments: [],
      updatedAt: NOW,
    });
    expect(document?.drafts.convB.attachments[0]?.attachment_id).toBe('att-2');
  });

  it('preserves updatedAt for unchanged content and stamps changed content', () => {
    const first = buildAgentComposerDraftDocument(
      { texts: { convA: 'one' }, attachments: {} },
      null,
      NOW,
    )!;
    const second = buildAgentComposerDraftDocument(
      { texts: { convA: 'one' }, attachments: {} },
      first,
      NOW + 5_000,
    )!;
    expect(second.drafts.convA.updatedAt).toBe(NOW);
    const third = buildAgentComposerDraftDocument(
      { texts: { convA: 'two' }, attachments: {} },
      second,
      NOW + 5_000,
    )!;
    expect(third.drafts.convA.updatedAt).toBe(NOW + 5_000);
  });

  it('evicts least-recently-updated drafts past the entry cap', () => {
    const texts: Record<string, string> = {};
    for (let index = 0; index < 105; index += 1) {
      texts[`conv-${index}`] = `draft ${index}`;
    }
    const document = buildAgentComposerDraftDocument(
      { texts, attachments: {} },
      null,
      NOW,
    )!;
    const keys = Object.keys(document.drafts);
    expect(keys).toHaveLength(100);
    expect(document.drafts['conv-0']).toBeUndefined();
    expect(document.drafts['conv-104']).toBeDefined();
  });

  it('skips oversized text and caps attachments per draft', () => {
    const many = Array.from({ length: 12 }, (_, index) => makeRef({
      attachment_id: `att-${index}`,
      object_ref: `oss://o/${index}`,
    }));
    const document = buildAgentComposerDraftDocument({
      texts: {
        convA: 'x'.repeat(16 * 1024 + 1),
        convB: '',
        convC: 'with refs',
      },
      attachments: { convA: many, convB: [makeRef()], convC: many },
    }, null, NOW)!;
    expect(document.drafts.convA).toBeUndefined();
    expect(document.drafts.convB.attachments).toHaveLength(1);
    expect(document.drafts.convC.attachments).toHaveLength(10);
  });
});

describe('authenticated composer persistence through the original storage kernel', () => {
  afterEach(() => vi.unstubAllGlobals());

  function setup() {
    const values = new Map<string, string>();
    const storage: Storage = {
      get length() { return values.size; },
      key: (index) => Array.from(values.keys())[index] ?? null,
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => { values.set(key, value); },
      removeItem: (key) => { values.delete(key); },
      clear: () => values.clear(),
    };
    vi.stubGlobal('window', { localStorage: storage });
    let scope: AgentComposerDraftScope | null = { actorPtid: 'actor-a', stationPeerId: 'station-a', epoch: 1 };
    let tables: AgentComposerDraftTables = { texts: {}, attachments: {} };
    const apply = (next: AgentComposerDraftTables) => {
      const before = tables;
      tables = next;
      owner.changed(next, before);
    };
    const owner = createAgentComposerDraftOwner({
      currentScope: () => scope,
      getTables: () => tables,
      setTables: apply,
    });
    const repository = (actor = 'actor-a', station = 'station-a') => (
      createDesktopClientStorageRuntime({ ptid: actor, stationPeerId: station }).repositories.agentComposerDrafts
    );
    return {
      owner, apply, repository, storage, values,
      tables: () => tables,
      switchScope: (next: AgentComposerDraftScope | null) => { scope = next; },
    };
  }

  it('restores text and attachments after close without exposing them to another Actor or Station', async () => {
    const env = setup();
    await env.owner.bootstrap();
    env.apply({ texts: { conv: 'original unsent' }, attachments: { conv: [makeRef()] } });
    // Close before the pending write settles; teardown must not delete it.
    env.owner.teardown();
    await env.owner.flush();
    expect(env.tables()).toEqual({ texts: {}, attachments: {} });
    for (const next of [
      { actorPtid: 'actor-b', stationPeerId: 'station-a', epoch: 2 },
      { actorPtid: 'actor-a', stationPeerId: 'station-b', epoch: 3 },
    ]) {
      env.switchScope(next);
      await env.owner.bootstrap();
      expect(env.tables()).toEqual({ texts: {}, attachments: {} });
    }
    env.switchScope({ actorPtid: 'actor-a', stationPeerId: 'station-a', epoch: 4 });
    await env.owner.bootstrap();
    expect(env.tables().texts.conv).toBe('original unsent');
    expect(env.tables().attachments.conv).toEqual([makeRef()]);
  });

  it('rejects late hydration from the previous Session epoch', async () => {
    const env = setup();
    await env.repository().write('task-composer', buildAgentComposerDraftDocument({
      texts: { conv: 'old account data' }, attachments: {},
    }, null));
    const oldHydration = env.owner.bootstrap();
    env.switchScope({ actorPtid: 'actor-b', stationPeerId: 'station-a', epoch: 2 });
    const newHydration = env.owner.bootstrap();
    await Promise.all([oldHydration, newHydration]);
    expect(env.tables().texts).toEqual({});
  });

  it('preserves typing and explicit clearing while saved drafts are being read', async () => {
    const env = setup();
    await env.repository().write('task-composer', buildAgentComposerDraftDocument({
      texts: { conv: 'saved', untouched: 'keep' }, attachments: { conv: [makeRef()] },
    }, null));
    const hydration = env.owner.bootstrap();
    env.apply({ texts: { conv: 'typed now' }, attachments: { conv: [makeRef()] } });
    env.apply({ texts: { conv: 'typed now' }, attachments: {} });
    await hydration;
    await env.owner.flush();
    expect(env.tables()).toEqual({ texts: { conv: 'typed now', untouched: 'keep' }, attachments: {} });
    env.owner.teardown();
    await env.owner.bootstrap();
    expect(env.tables().texts.conv).toBe('typed now');
    expect(env.tables().attachments.conv).toBeUndefined();
  });

  it('ignores unscoped legacy drafts and removes only a deliberately emptied scoped draft', async () => {
    const env = setup();
    const legacy = createDesktopAppStorageRuntime().repositories.agentComposerDrafts;
    const legacyText = 'unattributed legacy';
    await legacy.write('task-composer', buildAgentComposerDraftDocument({
      texts: { secret: legacyText }, attachments: {},
    }, null));
    await env.owner.bootstrap();
    expect(env.tables().texts).toEqual({});
    env.apply({ texts: { conv: 'draft' }, attachments: {} });
    await env.owner.flush();
    env.apply({ texts: {}, attachments: {} });
    await env.owner.flush();
    expect(await env.repository().readValue('task-composer')).toBeNull();
    expect(await legacy.readValue('task-composer')).not.toBeNull();
  });

  it('never persists before authentication or into the newly selected scope', async () => {
    const env = setup();
    env.switchScope(null);
    await env.owner.bootstrap();
    env.apply({ texts: { conv: 'unauthenticated' }, attachments: {} });
    expect(env.values.size).toBe(0);
    env.switchScope({ actorPtid: 'actor-a', stationPeerId: 'station-a', epoch: 1 });
    await env.owner.bootstrap();
    env.apply({ texts: { conv: 'account a' }, attachments: {} });
    env.switchScope({ actorPtid: 'actor-b', stationPeerId: 'station-a', epoch: 2 });
    env.apply({ texts: { conv: 'late a change' }, attachments: {} });
    await env.owner.bootstrap();
    await env.owner.flush();
    expect(await env.repository('actor-b').readValue('task-composer')).toBeNull();
    const saved = parseAgentComposerDraftDocument(await env.repository().readValue('task-composer'));
    expect(saved?.drafts.conv.text).toBe('account a');
  });

  it('keeps live edits and saved data when storage cannot be read, then retries hydration', async () => {
    const env = setup();
    await env.repository().write('task-composer', buildAgentComposerDraftDocument({
      texts: { untouched: 'saved original' }, attachments: {},
    }, null));
    const original = env.storage.getItem;
    env.storage.getItem = () => { throw new Error('temporarily unreadable'); };
    await env.owner.bootstrap();
    env.apply({ texts: { live: 'keep typing' }, attachments: {} });
    await env.owner.flush();
    env.storage.getItem = original;
    expect(parseAgentComposerDraftDocument(
      await env.repository().readValue('task-composer'),
    )?.drafts.untouched.text).toBe('saved original');
    await env.owner.bootstrap();
    expect(env.tables().texts).toEqual({ untouched: 'saved original', live: 'keep typing' });
  });
});
