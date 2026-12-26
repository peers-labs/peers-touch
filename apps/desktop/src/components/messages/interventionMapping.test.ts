import { describe, expect, it } from 'vitest';
import { ToolExecutionOwner } from '../../gen/proto/domain/agent/agent_pb';
import {
  interventionDecisionToApproval,
  isToolPermissionV2Enabled,
  toolCallToInterventionRequest,
} from './interventionMapping';
import type { ToolCallInfo } from '../../store/chat';

function tool(overrides: Partial<ToolCallInfo> = {}): ToolCallInfo {
  return { id: 't1', name: 'local_file_write', ...overrides };
}

describe('toolCallToInterventionRequest', () => {
  it('maps a file write args payload without trusting model cwd as root', () => {
    const req = toolCallToInterventionRequest(
      tool({
        name: 'local_file_write',
        args: JSON.stringify({ path: '/ws/src/a.ts', content: 'export const x=1', cwd: '/ws' }),
      }),
    );
    expect(req.family).toBe('file');
    expect(req.body).toBe('write');
    expect(req.path).toBe('/ws/src/a.ts');
    expect(req.breadcrumb).toEqual(['ws', 'src', 'a.ts']);
    // ToolCallInfo carries no host-known canonical root; model cwd is never
    // promoted to the workspace fence (mirrors Station MapToolCall).
    expect(req.root).toBe('');
    expect(req.risk).toBe('normal');
    expect(req.charCount).toBe('export const x=1'.length);
    expect(req.preview).toEqual(['export const x=1']);
    // File family offers conversation SESSION and folder-level WORKSPACE.
    expect(req.rememberable).toBe(true);
    expect(req.scopeOptions).toEqual(['ONCE', 'SESSION', 'WORKSPACE']);
  });

  it('maps a shell command and detects shell family', () => {
    const req = toolCallToInterventionRequest(
      tool({ name: 'local_shell_exec', args: JSON.stringify({ command: 'pnpm test', cwd: '/ws' }) }),
    );
    expect(req.family).toBe('shell');
    expect(req.body).toBe('shell');
    expect(req.command).toBe('pnpm test');
    expect(req.root).toBe('');
    // Shell WORKSPACE is withheld: shell grants remain exact argv fingerprints.
    expect(req.scopeOptions).toEqual(['ONCE', 'SESSION']);
  });

  it('flags destructive blacklist commands and withholds remember', () => {
    const req = toolCallToInterventionRequest(
      tool({ name: 'local_shell_exec', args: JSON.stringify({ command: 'rm -rf /' }) }),
    );
    expect(req.risk).toBe('blacklist');
    expect(req.blacklistRule).toBeTruthy();
    expect(req.rememberable).toBe(false);
  });

  it('never throws on malformed args and falls back to read', () => {
    const req = toolCallToInterventionRequest(tool({ name: 'mystery_tool', args: '{not json' }));
    expect(req.body).toBe('read');
    expect(req.family).toBe('file');
  });

  it('infers external CLI runtime from source when owner is unknown', () => {
    const req = toolCallToInterventionRequest(tool({ name: 'cli_run', source: 'trae-cli' }));
    expect(req.runtime).toBe('EXTERNAL_CLI');
    expect(req.adapter).toBe('trae');
  });

  it('prefers NATIVE_AGENT execution owner over generic source for CLI badge', () => {
    const req = toolCallToInterventionRequest(
      tool({
        name: 'Bash',
        source: 'peers_turn',
        executionOwner: ToolExecutionOwner.NATIVE_AGENT,
        args: JSON.stringify({ command: 'ls' }),
      }),
    );
    expect(req.runtime).toBe('EXTERNAL_CLI');
  });

  it('keeps DM badge when the client capability owner overrides a cli-looking source', () => {
    const req = toolCallToInterventionRequest(
      tool({
        name: 'cli_run',
        source: 'trae-cli',
        executionOwner: ToolExecutionOwner.CLIENT_CAPABILITY,
      }),
    );
    expect(req.runtime).toBe('DIRECT_MODEL');
    // Vendor adapter inference still feeds mode capability metadata.
    expect(req.adapter).toBe('trae');
  });

  it('maps STATION owner to the DM/Station-authority runtime', () => {
    const req = toolCallToInterventionRequest(
      tool({ name: 'web_fetch', executionOwner: ToolExecutionOwner.STATION }),
    );
    expect(req.runtime).toBe('DIRECT_MODEL');
  });

  it('accepts string execution owner names defensively', () => {
    const req = toolCallToInterventionRequest(
      tool({ name: 'Edit', executionOwner: 'native_agent' as unknown as ToolCallInfo['executionOwner'] }),
    );
    expect(req.runtime).toBe('EXTERNAL_CLI');
  });

  it('synthesizes a computed diff from old_string/new_string without fake line numbers', () => {
    const req = toolCallToInterventionRequest(
      tool({
        name: 'local_file_edit',
        args: JSON.stringify({
          path: '/ws/src/a.ts',
          old_string: 'const x = 1;',
          new_string: 'const x = 2;',
        }),
      }),
    );
    expect(req.body).toBe('edit');
    expect(req.diff).toBeTruthy();
    expect(req.diff?.hunks).toHaveLength(1);
    expect(req.diff?.hunks[0].header).toBe('');
    expect(req.diff?.added).toBe(1);
    expect(req.diff?.removed).toBe(1);
    expect(req.diff?.hunks[0].lines).toEqual([
      { type: 'del', text: 'const x = 1;' },
      { type: 'add', text: 'const x = 2;' },
    ]);
    // charCount follows the final (replacement) content.
    expect(req.charCount).toBe('const x = 2;'.length);
    expect(req.preview).toBeUndefined();
  });

  it('supports oldContent/newContent aliases and keeps context lines', () => {
    const req = toolCallToInterventionRequest(
      tool({
        name: 'platform_file_edit',
        args: JSON.stringify({
          path: 'a.md',
          oldContent: 'line1\nold\nline3',
          newContent: 'line1\nnew\nline3',
        }),
      }),
    );
    expect(req.body).toBe('edit');
    expect(req.diff?.hunks[0].lines).toEqual([
      { type: 'ctx', text: 'line1' },
      { type: 'del', text: 'old' },
      { type: 'add', text: 'new' },
      { type: 'ctx', text: 'line3' },
    ]);
    expect(req.diff?.added).toBe(1);
    expect(req.diff?.removed).toBe(1);
  });

  it('treats an empty old_string as a real insertion diff', () => {
    const req = toolCallToInterventionRequest(
      tool({
        name: 'local_file_edit',
        args: JSON.stringify({ path: 'a.txt', old_string: '', new_string: 'created' }),
      }),
    );
    expect(req.diff?.hunks[0].lines).toEqual([{ type: 'add', text: 'created' }]);
    expect(req.diff?.added).toBe(1);
    expect(req.diff?.removed).toBe(0);
  });

  it('degrades to preview when edit fields are incomplete', () => {
    const editOnlyOld = toolCallToInterventionRequest(
      tool({ name: 'local_file_edit', args: JSON.stringify({ path: 'a.ts', old_string: 'old' }) }),
    );
    expect(editOnlyOld.diff).toBeUndefined();
    expect(editOnlyOld.preview).toEqual(['old']);

    const emptyEdit = toolCallToInterventionRequest(
      tool({ name: 'local_file_edit', args: JSON.stringify({ path: 'a.ts' }) }),
    );
    expect(emptyEdit.diff).toBeUndefined();
    expect(emptyEdit.preview).toBeUndefined();
    expect(emptyEdit.charCount).toBeUndefined();
  });

  it('parses a real unified patch and degrades an unparseable patch to preview', () => {
    const patch = [
      '--- a/a.ts',
      '+++ b/a.ts',
      '@@ -1,2 +1,2 @@',
      ' const a = 1;',
      '-const b = 2;',
      '+const b = 3;',
    ].join('\n');
    const parsed = toolCallToInterventionRequest(
      tool({ name: 'local_file_patch', args: JSON.stringify({ path: 'a.ts', patch }) }),
    );
    expect(parsed.body).toBe('edit');
    expect(parsed.diff?.hunks[0].header).toBe('@@ -1,2 +1,2 @@');
    expect(parsed.diff?.added).toBe(1);
    expect(parsed.diff?.removed).toBe(1);
    expect(parsed.diff?.hunks[0].lines).toEqual([
      { type: 'ctx', text: 'const a = 1;' },
      { type: 'del', text: 'const b = 2;' },
      { type: 'add', text: 'const b = 3;' },
    ]);

    const rawPatch = toolCallToInterventionRequest(
      tool({ name: 'local_file_patch', args: JSON.stringify({ path: 'a.ts', patch: 'not a diff\njust text' }) }),
    );
    expect(rawPatch.diff).toBeUndefined();
    expect(rawPatch.preview).toEqual(['not a diff', 'just text']);
  });

  it('infers matchCount only from explicit structured signals', () => {
    const explicit = toolCallToInterventionRequest(
      tool({
        name: 'local_file_edit',
        args: JSON.stringify({ old_string: 'a', new_string: 'b', match_count: 3 }),
      }),
    );
    expect(explicit.matchCount).toBe(3);

    const arraySignal = toolCallToInterventionRequest(
      tool({
        name: 'local_file_edit',
        args: JSON.stringify({ old_string: 'a', new_string: 'b', matches: [{}, {}, {}] }),
      }),
    );
    expect(arraySignal.matchCount).toBe(3);

    const absent = toolCallToInterventionRequest(
      tool({ name: 'local_file_edit', args: JSON.stringify({ old_string: 'a', new_string: 'b' }) }),
    );
    expect(absent.matchCount).toBeUndefined();
  });

  it('maps timeout fields to seconds by the documented unit precedence', () => {
    const ms = toolCallToInterventionRequest(
      tool({ name: 'local_shell_exec', args: JSON.stringify({ command: 'x', timeout_ms: 120000 }) }),
    );
    expect(ms.timeoutSec).toBe(120);

    const sec = toolCallToInterventionRequest(
      tool({ name: 'local_shell_exec', args: JSON.stringify({ command: 'x', timeout_sec: 45 }) }),
    );
    expect(sec.timeoutSec).toBe(45);

    // Bare agent-CLI `timeout` is expressed in milliseconds.
    const bare = toolCallToInterventionRequest(
      tool({ name: 'local_shell_exec', args: JSON.stringify({ command: 'x', timeout: 30000 }) }),
    );
    expect(bare.timeoutSec).toBe(30);

    const duration = toolCallToInterventionRequest(
      tool({ name: 'local_shell_exec', args: JSON.stringify({ command: 'x', timeout: '2m' }) }),
    );
    expect(duration.timeoutSec).toBe(120);

    const none = toolCallToInterventionRequest(
      tool({ name: 'local_shell_exec', args: JSON.stringify({ command: 'x' }) }),
    );
    expect(none.timeoutSec).toBeUndefined();
  });

  it('does not invent out-of-root risk from model cwd/root arguments', () => {
    const req = toolCallToInterventionRequest(
      tool({
        name: 'local_file_write',
        args: JSON.stringify({
          path: '../../etc/passwd',
          content: 'x',
          cwd: '/ws',
          root: '/',
          workspace: '/',
          workspaceRoot: '/',
        }),
      }),
    );
    expect(req.risk).toBe('normal');
    expect(req.blacklistRule).toBeUndefined();
    expect(req.root).toBe('');
  });

  it('keeps the original args and payload hash untouched and is stable across calls', () => {
    const args = JSON.stringify({ path: '/ws/a.ts', old_string: 'a', new_string: 'b', cwd: '/ws' });
    const input = tool({
      name: 'local_file_edit',
      args,
      payloadHash: 'hash-original',
      executionOwner: ToolExecutionOwner.NATIVE_AGENT,
    });
    const snapshot = { ...input };
    const first = toolCallToInterventionRequest(input);
    const second = toolCallToInterventionRequest(input);

    expect(input.args).toBe(args);
    expect(input.payloadHash).toBe('hash-original');
    expect(input).toEqual(snapshot);
    expect(first).toEqual(second);
  });

  it('exposes verified persisted scopes when persistence is enabled', () => {
    const fileReq = toolCallToInterventionRequest(tool(), { grantScopePersisted: true });
    expect(fileReq.rememberable).toBe(true);
    expect(fileReq.scopeOptions).toEqual(['ONCE', 'SESSION', 'WORKSPACE']);

    const shellReq = toolCallToInterventionRequest(
      tool({ name: 'local_shell_exec', args: JSON.stringify({ command: 'pnpm test' }) }),
      { grantScopePersisted: true },
    );
    expect(shellReq.rememberable).toBe(true);
    expect(shellReq.scopeOptions).toEqual(['ONCE', 'SESSION']);
  });

  it('withholds remember when persistence is explicitly disabled', () => {
    const req = toolCallToInterventionRequest(tool(), { grantScopePersisted: false });
    expect(req.rememberable).toBe(false);
    expect(req.scopeOptions).toEqual(['ONCE']);
  });
});

describe('interventionDecisionToApproval', () => {
  it('maps allow-once to approved without answer', () => {
    expect(interventionDecisionToApproval({ choice: 'once', scope: 'SESSION', reason: '' })).toEqual({
      approved: true,
      choice: 'once',
    });
  });
  it('maps reject to not approved and carries the reason as answer', () => {
    expect(
      interventionDecisionToApproval({ choice: 'reject', scope: 'SESSION', reason: 'only src/' }),
    ).toEqual({ approved: false, answer: 'only src/', choice: 'reject' });
  });
});

describe('isToolPermissionV2Enabled', () => {
  it('defaults off without storage', () => {
    expect(isToolPermissionV2Enabled(null)).toBe(false);
  });
  it('reads the 1 flag', () => {
    const store = new Map<string, string>([['pt:tool-permission-v2', '1']]);
    expect(
      isToolPermissionV2Enabled({ getItem: (k: string) => store.get(k) ?? null } as unknown as Storage),
    ).toBe(true);
  });
});
