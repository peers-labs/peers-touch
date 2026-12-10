import { describe, expect, it } from 'vitest';

import {
  buildConversationFileEntries,
  conversationIconForTurnArtifact,
  deriveConversationFileName,
} from './conversationFiles';
import { classifyWorkspaceFsError } from '../../../../store/workspaceFs';
import type { MessageArtifact } from '../../../../store/chat';
import type { ChatFileArtifact } from '../../../../store/chatArtifacts';
import { ToolArtifactRole, ToolArtifactSourceSchema } from '../../../../gen/proto/domain/agent/agent_pb';
import { create } from '@bufbuild/protobuf';

function fenceArtifact(overrides: Partial<MessageArtifact> = {}): MessageArtifact {
  return {
    id: 'poem-fence-0',
    messageId: 'abcd1234efgh',
    kind: 'document',
    title: 'document:text:1',
    language: 'text',
    content: '静夜思\n\n床前明月光，疑是地上霜。\n举头望明月，低头思故乡。',
    createdAt: 1000,
    ...overrides,
  };
}

function turnArtifact(overrides: Partial<ChatFileArtifact> = {}): ChatFileArtifact {
  return {
    id: 'turn-art-1',
    conversationId: 'conv-1',
    turnId: 'turnabcd1234',
    agentId: 'agent-1',
    toolCallId: 'tool-1',
    name: 'utils.ts',
    size: 128,
    sha256: 'sha256-value',
    kind: 'file',
    mimeType: 'text/typescript',
    beforeSha256: '',
    unifiedDiff: '',
    diffTruncated: false,
    clientLocalRef: '',
    clientDeviceId: '',
    stationObjectRef: 'station-object-1',
    localAvailable: false,
    createdAt: 2000,
    ...overrides,
  };
}

describe('buildConversationFileEntries', () => {
  it('projects a fence document with a derived title and message source', () => {
    const poem = fenceArtifact();
    const entries = buildConversationFileEntries({
      messageArtifacts: [poem],
      turnArtifacts: [],
    });

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      key: 'fence:poem-fence-0',
      action: 'messagePreview',
      icon: 'document',
      name: '静夜思',
      titleKind: 'document',
      itemIndex: 1,
      language: 'text',
      sourceKind: 'message',
      sourceShortId: 'abcd1234',
      createdAt: 1000,
    });
    expect(entries[0].messageArtifact).toBe(poem);
    expect(entries[0].turnArtifact).toBeNull();
  });

  it('keeps code fences on the localized item-title fallback', () => {
    const code = fenceArtifact({
      id: 'code-fence-0',
      kind: 'code',
      title: 'code:ts:1',
      language: 'ts',
      content: 'const answer = 42;',
    });
    const entries = buildConversationFileEntries({
      messageArtifacts: [code],
      turnArtifacts: [],
    });

    expect(entries).toHaveLength(1);
    expect(entries[0].name).toBe('');
    expect(entries[0].titleKind).toBe('code');
    expect(entries[0].itemIndex).toBe(1);
    expect(entries[0].icon).toBe('code');
    expect(entries[0].language).toBe('ts');
  });

  it('projects server TurnArtifacts with turn source and the detail action', () => {
    const turn = turnArtifact();
    const entries = buildConversationFileEntries({
      messageArtifacts: [],
      turnArtifacts: [turn],
    });

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      key: 'turn:turn-art-1',
      action: 'turnDetail',
      icon: 'code',
      name: 'utils.ts',
      sourceKind: 'turn',
      sourceShortId: 'turnabcd',
      createdAt: 2000,
    });
    expect(entries[0].turnArtifact).toBe(turn);
    expect(entries[0].messageArtifact).toBeNull();
  });

  it('maps TurnArtifact icons by kind and extension', () => {
    expect(conversationIconForTurnArtifact(turnArtifact({ kind: 'image', mimeType: 'image/png', name: 'shot.png' })))
      .toBe('image');
    expect(conversationIconForTurnArtifact(turnArtifact({ name: 'config.json', mimeType: 'application/json' })))
      .toBe('structured');
    expect(conversationIconForTurnArtifact(turnArtifact({ name: 'notes.md', mimeType: 'text/markdown' })))
      .toBe('document');
    expect(conversationIconForTurnArtifact(turnArtifact({ name: 'diagram.mermaid' })))
      .toBe('diagram');
    expect(conversationIconForTurnArtifact(turnArtifact({ name: 'noext' })))
      .toBe('document');
  });

  it('deduplicates repeated rows by source artifact id', () => {
    const poem = fenceArtifact();
    const turn = turnArtifact();

    const fenceOnly = buildConversationFileEntries({
      messageArtifacts: [poem, poem],
      turnArtifacts: [],
    });
    expect(fenceOnly).toHaveLength(1);

    const turnOnly = buildConversationFileEntries({
      messageArtifacts: [],
      turnArtifacts: [turn, turn],
    });
    expect(turnOnly).toHaveLength(1);
  });

  it('retains a same-titled message and Station receipt as separate source identities', () => {
    const poem = fenceArtifact({ id: 'jingye-fence', createdAt: 1000 });
    const receipt = turnArtifact({
      id: 'turn-jingye',
      name: '静夜思.txt',
      turnId: 'turnjingye01',
      createdAt: 2000,
    });

    const entries = buildConversationFileEntries({
      messageArtifacts: [poem],
      turnArtifacts: [receipt],
    });

    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      key: 'turn:turn-jingye',
      action: 'turnDetail',
      name: '静夜思.txt',
      sourceKind: 'turn',
      sourceShortId: 'turnjing',
    });
    // Display names cannot prove that different source bytes are identical.
    expect(entries[0].turnArtifact).toBe(receipt);
    expect(entries[0].messageArtifact).toBeNull();
    expect(entries[1].messageArtifact).toBe(poem);
    expect(entries[1].action).toBe('messagePreview');
  });

  it('keeps distinct deliverables separate and sorts newest first', () => {
    const poem = fenceArtifact({ id: 'poem-1', createdAt: 1000 });
    const other = turnArtifact({
      id: 'turn-other',
      name: 'other.txt',
      turnId: 'turnzzzz9999',
      createdAt: 3000,
    });

    const entries = buildConversationFileEntries({
      messageArtifacts: [poem],
      turnArtifacts: [other],
    });

    expect(entries).toHaveLength(2);
    expect(entries[0].key).toBe('turn:turn-other');
    expect(entries[1].key).toBe('fence:poem-1');
  });

  it('returns an empty list when both sources are empty', () => {
    expect(buildConversationFileEntries({ messageArtifacts: [], turnArtifacts: [] })).toEqual([]);
  });

  it('keeps BEFORE resources out of produced-file entries while retaining AFTER', () => {
    const before = turnArtifact({
      id: 'before',
      toolSource: create(ToolArtifactSourceSchema, { role: ToolArtifactRole.BEFORE }),
    });
    const after = turnArtifact({
      id: 'after',
      toolSource: create(ToolArtifactSourceSchema, { role: ToolArtifactRole.AFTER }),
    });
    expect(buildConversationFileEntries({
      messageArtifacts: [], turnArtifacts: [before, after],
    }).map(entry => entry.key)).toEqual(['turn:after']);
  });
});

describe('deriveConversationFileName', () => {
  it('strips markdown heading markers from the title line', () => {
    const artifact = fenceArtifact({ content: '# 项目说明\n\n正文内容' });
    expect(deriveConversationFileName(artifact)).toBe('项目说明');
  });

  it('refuses over-long or illegal title lines instead of fabricating a name', () => {
    const longTitle = fenceArtifact({ content: `${'静'.repeat(49)}\n\nbody` });
    expect(deriveConversationFileName(longTitle)).toBe('');

    const illegal = fenceArtifact({ content: 'a/b:c?\n\nbody' });
    expect(deriveConversationFileName(illegal)).toBe('');
  });

  it('does not derive names for non-document kinds', () => {
    const code = fenceArtifact({ kind: 'code', language: 'python', content: 'value = 42\n' });
    expect(deriveConversationFileName(code)).toBe('');
  });
});

describe('classifyWorkspaceFsError remote sandbox regression', () => {
  it('recognizes the Rust UNAVAILABLE code plus the agent locale key in message', () => {
    expect(classifyWorkspaceFsError({
      code: 'UNAVAILABLE',
      message: 'agent.workspaceRemoteSandbox',
    })).toBe('remoteSandbox');
  });

  it('recognizes the chat namespace remoteSandbox key and raw strings', () => {
    expect(classifyWorkspaceFsError({ message: 'chat.workbench.file.remoteSandbox' }))
      .toBe('remoteSandbox');
    expect(classifyWorkspaceFsError('agent.workspaceRemoteSandbox')).toBe('remoteSandbox');
  });

  it('still classifies binary and not-found message keys', () => {
    expect(classifyWorkspaceFsError({ code: 'UNAVAILABLE', message: 'agent.workspaceBinaryFile' }))
      .toBe('binary');
    expect(classifyWorkspaceFsError({ code: 'NOT_FOUND', message: 'agent.workspacePathNotFound' }))
      .toBe('notFound');
  });

  it('falls back to unavailable for ordinary command failures', () => {
    expect(classifyWorkspaceFsError({ code: 'CONFLICT', message: 'agent.workspaceOperationFailed' }))
      .toBe('unavailable');
    expect(classifyWorkspaceFsError(new Error('network down'))).toBe('unavailable');
  });
});
