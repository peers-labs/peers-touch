import { create, toBinary } from '@bufbuild/protobuf';
import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ListToolGrantsResponseSchema,
  RevokeToolGrantResponseSchema,
} from '../gen/proto/domain/agent/agent_config_pb';
import { api } from './desktop_api';

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(),
}));

function resolveProto(schema: Parameters<typeof toBinary>[0], message: unknown) {
  vi.mocked(invoke).mockResolvedValueOnce({
    ok: true,
    data: Array.from(toBinary(schema, message as never)),
  });
}

describe('desktop tool grant API', () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
  });

  it('lists active grants through the rust command and decodes timestamps', async () => {
    resolveProto(
      ListToolGrantsResponseSchema,
      create(ListToolGrantsResponseSchema, {
        grants: [{
          id: 'grant-1',
          scope: 'WORKSPACE',
          capability: 'filesystem.write',
          resourceLabel: 'ref-abcd1234',
          conversationBound: false,
          createdAtUnix: 1700000000n,
          expiresAtUnix: 0n,
          status: 'active',
        }],
      }),
    );

    const grants = await api.listToolGrants();

    expect(grants).toHaveLength(1);
    expect(grants[0]?.resourceLabel).toBe('ref-abcd1234');
    expect(grants[0]?.createdAtUnix).toBe(1700000000n);
    expect(invoke).toHaveBeenCalledWith('agent_tool_grant_list', {
      input: { conversationId: '', activeOnly: true },
    });
  });

  it('passes the optional conversation filter', async () => {
    resolveProto(
      ListToolGrantsResponseSchema,
      create(ListToolGrantsResponseSchema, { grants: [] }),
    );

    await api.listToolGrants({ conversationId: 'conv-9', activeOnly: false });

    expect(invoke).toHaveBeenCalledWith('agent_tool_grant_list', {
      input: { conversationId: 'conv-9', activeOnly: false },
    });
  });

  it('revokes a grant and decodes the transition flag', async () => {
    resolveProto(
      RevokeToolGrantResponseSchema,
      create(RevokeToolGrantResponseSchema, { revoked: true, grantId: 'grant-1' }),
    );

    const response = await api.revokeToolGrant('grant-1');

    expect(response.revoked).toBe(true);
    expect(response.grantId).toBe('grant-1');
    expect(invoke).toHaveBeenCalledWith('agent_tool_grant_revoke', {
      input: { grantId: 'grant-1' },
    });
  });
});
