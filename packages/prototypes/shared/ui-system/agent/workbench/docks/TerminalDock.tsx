/**
 * TerminalDock — one shell per tab, opened directly in the task workspace.
 *
 * The only chrome is the zsh tab strip and the shell prompt. There is no
 * start form, command/argument launcher, status tag, cwd header or kill
 * button: `+` opens another shell in the same workspace, and the current
 * directory is expressed by the prompt itself. Each shell keeps its own
 * output and draft while the Workbench stays mounted. The dock owns no PTY;
 * the deterministic line stream only demonstrates in-shell typing.
 */
import { useEffect, useRef } from 'react';
import { Button, Flex, Icon, IconButton, ScrollArea, TextArea } from '@peers-touch/ui';
import { TerminalSurface, TerminalLine } from '@peers-touch/ui-composite';
import { makeTranslate, usePrefs } from '../../../prefs';
import type { WorkspaceChoice } from '../../conversation/composer-data';
import { SEED_FILE_TREE } from '../workbench-data';

interface PreviewShell {
  sessionId: string;
  cwd: string;
  lines: TerminalLine[];
  draft: string;
}

export interface TerminalWorkspaceState {
  sessions: PreviewShell[];
  activeId: string;
  nextNumber: number;
}

function basename(path: string): string {
  return path.split('/').filter(Boolean).pop() ?? path;
}

function shellCwd(workspace: WorkspaceChoice): string {
  return workspace.kind === 'local' ? workspace.detail : '/workspace';
}

function makeShell(workspace: WorkspaceChoice, number: number): PreviewShell {
  return { sessionId: `${workspace.id}-shell-${number}`, cwd: shellCwd(workspace), lines: [], draft: '' };
}

/** Opening the terminal already means one shell in the selected workspace. */
export function createTerminalWorkspace(workspace: WorkspaceChoice): TerminalWorkspaceState {
  const shell = makeShell(workspace, 1);
  return { sessions: [shell], activeId: shell.sessionId, nextNumber: 2 };
}

export function TerminalDock({ workspace, state, onChange }: {
  workspace: WorkspaceChoice;
  state: TerminalWorkspaceState;
  onChange: (state: TerminalWorkspaceState) => void;
}) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const active = state.sessions.find(item => item.sessionId === state.activeId) ?? state.sessions[0];

  useEffect(() => { inputRef.current?.focus(); }, [active.sessionId]);

  const patchActive = (patch: Partial<PreviewShell>) => onChange({
    ...state,
    sessions: state.sessions.map(item => (item.sessionId === active.sessionId ? { ...item, ...patch } : item)),
  });

  const newShell = () => {
    const shell = makeShell(workspace, state.nextNumber);
    onChange({ sessions: [...state.sessions, shell], activeId: shell.sessionId, nextNumber: state.nextNumber + 1 });
  };

  const closeShell = (id: string) => {
    if (state.sessions.length === 1) return;
    const sessions = state.sessions.filter(item => item.sessionId !== id);
    onChange({
      ...state,
      sessions,
      activeId: state.activeId === id ? sessions[sessions.length - 1].sessionId : state.activeId,
    });
  };

  const runCommand = () => {
    const command = active.draft.trim();
    if (!command) return;
    if (command === 'clear') { patchActive({ lines: [], draft: '' }); return; }
    const output = command === 'pwd'
      ? active.cwd
      : command === 'ls' && workspace.kind === 'local'
        ? SEED_FILE_TREE.filter(item => item.status !== 'D').map(item => item.name).join('  ')
        : command.startsWith('echo ')
          ? command.slice(5)
          : t('agent.wb.terminal.previewCommand');
    const base = `${active.sessionId}-${active.lines.length}`;
    patchActive({
      draft: '',
      lines: [
        ...active.lines,
        { id: `${base}-in`, stream: 'stdin', text: command },
        { id: `${base}-out`, stream: 'stdout', text: output },
      ],
    });
  };

  return (
    <div className="pa-wb-dock pa-wb-term" data-pt-wb-terminal-panel data-pt-terminal-workspace={workspace.id}>
      <Flex direction="row" align="center" gap={2} className="pa-wb-term__strip">
        <ScrollArea className="pa-wb-term__tabs">
          <Flex direction="row" align="center" gap={2}>
            {state.sessions.map((session, index) => (
              <Flex key={session.sessionId} direction="row" align="center"
                className="pa-wb-term__tab-wrap" data-pt-wb-terminal-session={session.sessionId}>
                <Button
                  actionId={`wb.terminal.tab.${session.sessionId}`}
                  emphasis={session.sessionId === active.sessionId ? 'secondary' : 'quiet'}
                  density="compact"
                  className="pa-wb-term__tab"
                  aria-current={session.sessionId === active.sessionId ? 'page' : undefined}
                  leading={<Icon iconId="terminal" size={13} />}
                  label={`zsh ${index + 1}`}
                  onActivate={() => onChange({ ...state, activeId: session.sessionId })}
                />
                {state.sessions.length > 1 && (
                  <IconButton
                    actionId={`wb.terminal.close.${session.sessionId}`}
                    iconId="close"
                    iconSize={11}
                    label={t('agent.wb.terminal.closeShell')}
                    emphasis="quiet"
                    density="compact"
                    className="pa-wb-term__tab-close"
                    onActivate={() => closeShell(session.sessionId)}
                  />
                )}
              </Flex>
            ))}
          </Flex>
        </ScrollArea>
        <IconButton
          actionId="wb.terminal.add"
          iconId="plus"
          iconSize={15}
          label={t('agent.wb.terminal.newShell')}
          emphasis="quiet"
          density="compact"
          data-pt-wb-terminal-add
          onActivate={newShell}
        />
      </Flex>

      <TerminalSurface
        className="pa-wb-term__surface"
        appearance="embedded"
        chrome={false}
        lines={active.lines}
        status="running"
        maxHeight="100%"
        emptyLabel=""
        data-pt-wb-terminal-surface
        input={(
          <Flex direction="row" align="center" gap={6} className="pa-wb-term__prompt-row">
            <span className="pa-wb-term__prompt" aria-hidden="true"
              title={`peers@agent ${basename(active.cwd)} %`}>
              peers@agent {basename(active.cwd)} %
            </span>
            <TextArea
              ref={inputRef}
              value={active.draft}
              framing="embedded"
              minimumRows={1}
              maximumRows={4}
              density="compact"
              aria-label={t('agent.wb.terminal.input')}
              data-pt-terminal-input
              className="pa-wb-term__input"
              onValueChange={draft => patchActive({ draft })}
              onEnter={event => { if (event.shiftKey) return; event.preventDefault(); runCommand(); }}
            />
          </Flex>
        )}
      />
    </div>
  );
}
