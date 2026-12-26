import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Check,
  ChevronDown,
  ClipboardList,
  FilePenLine,
  FolderGit2,
  FolderOpen,
  FolderSymlink,
  Hand,
  History,
  Loader2,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { Button, Dialog, Flex, Popover, TextField } from '@peers-touch/ui';
import { useTranslation } from 'react-i18next';
import {
  api,
  type AgentWorkspaceChoice,
  type AgentWorkspaceState,
} from '../../services/desktop_api';
import {
  CapabilityApprovalPolicy,
  type AgentCapabilityBinding,
} from '../../gen/proto/domain/agent/capability_pb';
import { useAgentCapabilityStore } from '../../store/agentCapabilities';
import {
  useAgentPermissionModeStore,
} from '../../store/agentPermissionMode';
import { log } from '../../utils/logger';
import { confirmRequest, notifyError } from '../../ui/feedback';
import { RememberedGrantsModal } from './RememberedGrantsModal';

// Stable empty reference: zustand selectors must never return a fresh
// literal array or useSyncExternalStore sees a changed snapshot every render
// and React 19 loops with "Maximum update depth exceeded" (#185).
const EMPTY_BINDINGS: AgentCapabilityBinding[] = [];

// Full Access uses the north-star warning token (deliberate risk mode) rather
// than a bespoke orange palette.
const FULL_ACCESS_COLOR = 'var(--pt-warning)';
const FULL_ACCESS_BG = 'var(--pt-warningSubtle)';

function basenameOf(locator: string): string {
  const segments = locator.split('/');
  return segments[segments.length - 1] || locator;
}

// Local capabilities that run inside the granted workspace and whose
// approval policy Full Access relaxes (Station AUTO = no per-call prompt).
const LOCAL_TOOL_CAPABILITIES = [
  'filesystem.read',
  'filesystem.list',
  'filesystem.write',
  'filesystem.edit',
  'filesystem.glob',
  'filesystem.search',
  'filesystem.patch',
  'shell.execute',
  'shell.allowlist',
] as const;

export interface WorkspaceSelectorProps {
  agentId?: string;
  agentVersion?: number;
}

interface WorkspaceMenuEntry {
  key: string;
  icon?: ReactNode;
  title: string;
  description?: string;
  active?: boolean;
  accent?: boolean;
  onClick?: () => void;
  trailing?: ReactNode;
  testAttr?: Record<string, string>;
}

interface WorkspaceMenuSection {
  header: string;
  entries: WorkspaceMenuEntry[];
}

// One capability session has one active working directory and one
// machine-local shell authorization. Both are per-session grants the user
// sets explicitly; neither Station nor the model can raise them.
export function WorkspaceSelector({ agentId, agentVersion }: WorkspaceSelectorProps) {
  const { t } = useTranslation(['chat', 'common']);
  const [state, setState] = useState<AgentWorkspaceState | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [worktreeBase, setWorktreeBase] = useState<AgentWorkspaceChoice | null>(null);
  const [worktreeName, setWorktreeName] = useState('');
  const [grantsOpen, setGrantsOpen] = useState(false);

  const manifests = useAgentCapabilityStore((s) => s.manifests);
  const upsertBinding = useAgentCapabilityStore((s) => s.upsertBinding);
  const bindings = useAgentCapabilityStore((s) =>
    agentId ? (s.bindingsByAgentId[agentId] ?? EMPTY_BINDINGS) : EMPTY_BINDINGS,
  );
  const permissionMode = useAgentPermissionModeStore((s) => s.mode);
  const setPermissionMode = useAgentPermissionModeStore((s) => s.setMode);
  const hydratePermissionMode = useAgentPermissionModeStore((s) => s.hydrate);

  const refresh = useCallback(async () => {
    try {
      const next = await api.agentWorkspaceList();
      setState(next);
      hydratePermissionMode(next.permissionMode);
    } catch (error) {
      log.warn('workspace', 'load workspace state failed', { error: String(error) });
    }
  }, [hydratePermissionMode]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const run = useCallback(async (
    operation: Promise<AgentWorkspaceState>,
  ): Promise<AgentWorkspaceState | undefined> => {
    setLoading(true);
    try {
      const next = await operation;
      setState(next);
      hydratePermissionMode(next.permissionMode);
      return next;
    } catch (error) {
      const message = error instanceof Error
        ? error.message
        : t('chat.input.workspace.failed');
      notifyError(message);
      log.warn('workspace', 'workspace operation failed', { error: String(error) });
      return undefined;
    } finally {
      setLoading(false);
    }
  }, [hydratePermissionMode, t]);

  const activate = useCallback((locator: string | null) => {
    void run(api.agentWorkspaceActivate(locator)).then(() => setOpen(false));
  }, [run]);

  // Converge the local tool capabilities' approval policy so Full Access is
  // hands-free (AUTO) and Standard returns to per-call confirmation (MANUAL).
  const convergeToolApprovals = useCallback(async (fullAccess: boolean) => {
    if (!agentId || !agentVersion) return;
    const policy = fullAccess
      ? CapabilityApprovalPolicy.AUTO
      : CapabilityApprovalPolicy.MANUAL;
    await Promise.all(
      LOCAL_TOOL_CAPABILITIES.map(async (capabilityId) => {
        const binding: AgentCapabilityBinding | undefined = bindings.find(
          (b) => b.capabilityId === capabilityId,
        );
        if (!binding || !binding.enabled) return;
        if (binding.approvalPolicy === policy) return;
        const manifest = manifests.find(
          (m) => m.capabilityId === capabilityId && m.version === binding.capabilityVersion,
        );
        if (!manifest) return;
        await upsertBinding({
          bindingId: binding.bindingId,
          agentId,
          capabilityId,
          capabilityVersion: binding.capabilityVersion,
          enabled: true,
          approvalPolicy: policy,
          expectedAgentVersion: agentVersion,
          expectedBindingRevision: binding.revision,
          idempotencyKey: crypto.randomUUID(),
        });
      }),
    );
  }, [agentId, agentVersion, bindings, manifests, upsertBinding]);

  const setFullAccess = useCallback(async (fullAccess: boolean) => {
    const next = await run(api.agentWorkspaceSetShellAccess(fullAccess));
    if (!next) return;
    try {
      await convergeToolApprovals(fullAccess);
    } catch (error) {
      // Device grant already applied; a binding-convergence failure only
      // means approvals stay manual. Surface it but do not roll the shell.
      notifyError(t('chat.input.workspace.approvalConvergeFailed'));
      log.warn('workspace', 'tool approval converge failed', { error: String(error) });
    }
    // Keep the permission mode in sync with the Standard/Full shell choice.
    void setPermissionMode(fullAccess ? 'trustedWorkspace' : 'ask');
    void refresh();
  }, [convergeToolApprovals, refresh, run, setPermissionMode, t]);

  const requestFullAccess = useCallback(() => {
    void confirmRequest({
      title: t('chat.input.workspace.fullAccessConfirmTitle'),
      description: t('chat.input.workspace.fullAccessConfirmBody'),
      confirmLabel: t('chat.input.workspace.fullAccessConfirmOk'),
      cancelLabel: t('common:common.action.cancel'),
      tone: 'danger',
    }).then((confirmed) => {
      if (confirmed) void setFullAccess(true);
    });
  }, [setFullAccess, t]);

  const pickFolder = useCallback(async () => {
    let folder: string;
    try {
      folder = await api.ossPickLocalFolder();
    } catch {
      return; // user cancelled the native dialog
    }
    const added = await run(api.agentWorkspaceAddDirectory(folder));
    if (added) activate(added.currentRoot ?? folder);
  }, [activate, run]);

  const removeChoice = useCallback((choice: AgentWorkspaceChoice) => {
    void run(api.agentWorkspaceRemove(choice.locator));
  }, [run]);

  const createWorktree = useCallback(() => {
    const base = worktreeBase;
    const name = worktreeName.trim();
    setWorktreeBase(null);
    setWorktreeName('');
    if (!base || !name) return;
    void run(api.agentWorkspaceCreateWorktree(base.locator, name)).then((next) => {
      if (next?.currentRoot) setOpen(false);
    });
  }, [worktreeBase, worktreeName, run]);

  const fullAccess = state?.shellAccess === 'full';
  const currentRoot = state?.currentRoot ?? null;

  // Mode-first pill label: permission mode dominates; a project folder
  // (when granted) replaces the generic "Sandbox" text.
  const pill = useMemo(() => {
    if (fullAccess) {
      return {
        icon: <ShieldAlert size={14} />,
        label: t('chat.input.workspace.fullShort'),
        tone: 'full' as const,
        title: currentRoot
          ? `${t('chat.input.workspace.fullShort')} · ${currentRoot}`
          : t('chat.input.workspace.fullShort'),
      };
    }
    if (currentRoot) {
      return {
        icon: <FolderGit2 size={14} />,
        label: basenameOf(currentRoot),
        tone: 'project' as const,
        title: currentRoot,
      };
    }
    return {
      icon: <FolderOpen size={14} />,
      label: t('chat.input.workspace.sandboxShort'),
      tone: 'sandbox' as const,
      title: t('chat.input.workspace.title'),
    };
  }, [currentRoot, fullAccess, t]);

  // Compact row anatomy: fixed icon tile, flexible title/description track
  // that ellipsizes inside its own column, and a fixed trailing active
  // marker. The main action is a full-width quiet Button; per-row actions are
  // siblings (never nested buttons) in the trailing track.
  const renderEntry = (entry: WorkspaceMenuEntry) => {
    const iconTile = (
      <span
        style={{
          width: 28,
          height: 28,
          borderRadius: 8,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
          color: entry.accent ? FULL_ACCESS_COLOR : 'var(--pt-secondary)',
          background: entry.accent ? FULL_ACCESS_BG : 'var(--pt-subtle)',
        }}
      >
        {entry.icon}
      </span>
    );
    const activeMarker = (
      <span
        aria-label={entry.active ? t('chat.input.workspace.active') : undefined}
        title={entry.active ? t('chat.input.workspace.active') : undefined}
        style={{
          width: 18,
          flexShrink: 0,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--pt-success)',
          visibility: entry.active ? 'visible' : 'hidden',
        }}
      >
        {entry.active && <Check size={15} strokeWidth={2.6} aria-hidden="true" />}
      </span>
    );
    return (
      <Flex
        key={entry.key}
        direction="row"
        align="center"
        gap={6}
        data-pt-workspace-row={entry.active ? 'active' : undefined}
        {...(entry.testAttr ?? {})}
      >
        <Button
          actionId={`workspace.${entry.key}`}
          emphasis="quiet"
          contentAlign="start"
          style={{ flex: 1, minWidth: 0 }}
          onActivate={entry.onClick}
        >
          <Flex direction="row" align="center" gap={10} style={{ width: '100%', minWidth: 0 }}>
            {iconTile}
            <Flex direction="column" gap={1} style={{ flex: 1, minWidth: 0, alignItems: 'flex-start' }}>
              <span
                style={{
                  fontSize: 13,
                  fontWeight: 500,
                  lineHeight: 1.35,
                  color: entry.accent ? FULL_ACCESS_COLOR : 'var(--pt-text)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  width: '100%',
                }}
              >
                {entry.title}
              </span>
              {entry.description ? (
                <span
                  style={{
                    fontSize: 11,
                    lineHeight: 1.35,
                    color: 'var(--pt-muted)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    width: '100%',
                  }}
                >
                  {entry.description}
                </span>
              ) : null}
            </Flex>
            {activeMarker}
          </Flex>
        </Button>
        {entry.trailing}
      </Flex>
    );
  };

  const sections = useMemo<WorkspaceMenuSection[]>(() => {
    const directory: WorkspaceMenuEntry[] = [
      {
        key: 'sandbox',
        icon: <FolderOpen size={14} />,
        title: t('chat.input.workspace.sandboxShort'),
        description: t('chat.input.workspace.sandboxDesc'),
        active: !currentRoot,
        onClick: () => activate(null),
      },
    ];
    if (currentRoot) {
      directory.push({
        key: 'current-project',
        icon: <FolderGit2 size={14} />,
        title: basenameOf(currentRoot),
        description: currentRoot,
        active: true,
      });
    }
    directory.push({
      key: 'choose',
      icon: <FolderSymlink size={14} />,
      title: t('chat.input.workspace.chooseFolder'),
      onClick: () => void pickFolder(),
    });

    const result: WorkspaceMenuSection[] = [
      { header: t('chat.input.workspace.directoryGroup'), entries: directory },
    ];

    const choices = (state?.choices ?? []).filter((c) => c.locator !== currentRoot);
    if (choices.length > 0) {
      result.push({
        header: t('chat.input.workspace.recentProjects'),
        entries: choices.map((choice) => ({
          key: `choice-${choice.locator}`,
          title: choice.label,
          description: choice.worktreeBase
            ? t('chat.input.workspace.worktreeOf', { base: choice.worktreeBase })
            : choice.locator,
          onClick: () => activate(choice.locator),
          trailing: (
            <Flex direction="row" gap={2}>
              {choice.isGit && !choice.worktreeBase && (
                <Button
                  actionId={`workspace.worktree-${choice.locator}`}
                  aria-label={t('chat.input.workspace.createWorktree')}
                  title={t('chat.input.workspace.createWorktree')}
                  emphasis="quiet"
                  density="compact"
                  leading={<FolderGit2 size={12} />}
                  data-pt-agent-workspace-worktree
                  onActivate={(event) => {
                    event.stopPropagation();
                    setWorktreeBase(choice);
                    setWorktreeName('');
                  }}
                />
              )}
              <Button
                actionId={`workspace.remove-${choice.locator}`}
                aria-label={t('chat.input.workspace.removeChoice')}
                title={t('chat.input.workspace.removeChoice')}
                emphasis="quiet"
                density="compact"
                leading={<X size={12} />}
                data-pt-agent-workspace-remove
                onActivate={(event) => {
                  event.stopPropagation();
                  removeChoice(choice);
                }}
              />
            </Flex>
          ),
        })),
      });
    }

    if (currentRoot) {
      result.push({
        header: '',
        entries: [{
          key: 'restore',
          icon: <RotateCcw size={14} />,
          title: t('chat.input.workspace.restore'),
          onClick: () => activate(null),
        }],
      });
    }

    result.push({
      header: t('chat.input.workspace.permissionsGroup'),
      entries: [
        {
          key: 'access-standard',
          icon: <Hand size={14} />,
          title: t('chat.tool.intervention.modeAsk'),
          description: t('chat.tool.intervention.modeAskDesc'),
          active: permissionMode === 'ask' && !fullAccess,
          onClick: () => {
            if (fullAccess) {
              void setFullAccess(false);
            } else if (permissionMode !== 'ask') {
              void setPermissionMode('ask');
            }
          },
        },
        {
          key: 'access-accept-edits',
          icon: <FilePenLine size={14} />,
          title: t('chat.tool.intervention.modeAcceptEdits'),
          description: t('chat.tool.intervention.modeAcceptEditsDesc'),
          active: permissionMode === 'acceptEdits',
          onClick: () => {
            if (fullAccess) {
              void setFullAccess(false).then(() => setPermissionMode('acceptEdits'));
            } else if (permissionMode !== 'acceptEdits') {
              void setPermissionMode('acceptEdits');
            }
          },
        },
        {
          key: 'access-full',
          icon: <ShieldCheck size={14} />,
          title: t('chat.tool.intervention.modeTrusted'),
          description: t('chat.tool.intervention.modeTrustedDesc'),
          active: permissionMode === 'trustedWorkspace' && fullAccess,
          accent: true,
          onClick: () => { if (!fullAccess) requestFullAccess(); },
        },
        {
          key: 'access-plan',
          icon: <ClipboardList size={14} />,
          title: t('chat.tool.intervention.modePlan'),
          description: t('chat.tool.intervention.modePlanDesc'),
          active: permissionMode === 'plan',
          onClick: () => {
            if (fullAccess) {
              void setFullAccess(false).then(() => setPermissionMode('plan'));
            } else if (permissionMode !== 'plan') {
              void setPermissionMode('plan');
            }
          },
        },
        {
          key: 'remembered-grants',
          icon: <History size={14} />,
          title: t('chat.input.workspace.grants.menu'),
          onClick: () => {
            setOpen(false);
            setGrantsOpen(true);
          },
        },
      ],
    });
    return result;
  }, [activate, currentRoot, fullAccess, pickFolder, removeChoice, requestFullAccess,
    setFullAccess, setPermissionMode, state, t, permissionMode]);

  // Semantic tones use a quiet tint only; the canonical quiet Button owns
  // geometry and hover, so the pill must not paint a heavy strong border that
  // reads like a disabled input next to the model/action pickers.
  const toneStyle = pill.tone === 'full'
    ? { color: FULL_ACCESS_COLOR, background: FULL_ACCESS_BG }
    : pill.tone === 'project'
      ? { color: 'var(--pt-primary)', background: 'var(--pt-primarySubtle)' }
      : {};

  const menuContent = (
    <div
      role="menu"
      aria-label={t('chat.input.workspace.title')}
      style={{ width: 320, maxWidth: 'calc(100vw - 32px)', maxHeight: 'min(460px, 70vh)', overflowY: 'auto' }}
    >
      {sections.map((section, sectionIndex) => (
        <div key={`${section.header || 'section'}-${sectionIndex}`}>
          {section.header ? (
            <div style={{ padding: '6px 8px 2px', fontSize: 11, fontWeight: 600, color: 'var(--pt-muted)' }}>
              {section.header}
            </div>
          ) : sectionIndex > 0 ? (
            <div style={{ height: 1, margin: '4px 2px', background: 'var(--pt-border)' }} />
          ) : null}
          {section.entries.map(renderEntry)}
        </div>
      ))}
    </div>
  );

  return (
    <>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) void refresh();
        }}
        placement="top"
        arrow={false}
        label={t('chat.input.workspace.title')}
        content={menuContent}
      >
        <Button
          actionId="workspace.selector"
          emphasis="quiet"
          density="compact"
          data-pt-agent-workspace-selector
          data-tone={pill.tone}
          aria-haspopup="menu"
          aria-label={t('chat.input.workspace.title')}
          title={pill.title}
          leading={loading
            ? <Loader2 size={14} style={{ flexShrink: 0, animation: 'spin 1s linear infinite' }} />
            : pill.icon}
          trailing={<ChevronDown size={12} style={{ flexShrink: 0, opacity: 0.65 }} />}
          style={{ maxWidth: 220, ...toneStyle }}
        >
          <span
            style={{
              minWidth: 0,
              flex: '0 1 auto',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {pill.label}
          </span>
        </Button>
      </Popover>
      {worktreeBase !== null && (
        <Dialog
          open
          title={t('chat.input.workspace.createWorktree')}
          onDismiss={() => {
            setWorktreeBase(null);
            setWorktreeName('');
          }}
          footer={(
            <Flex direction="row" justify="flex-end" gap={8}>
              <Button
                actionId="worktree.cancel"
                emphasis="secondary"
                onActivate={() => {
                  setWorktreeBase(null);
                  setWorktreeName('');
                }}
              >
                {t('common:common.action.cancel')}
              </Button>
              <Button
                actionId="worktree.confirm"
                emphasis="primary"
                onActivate={createWorktree}
              >
                {t('chat.input.workspace.createWorktreeConfirm')}
              </Button>
            </Flex>
          )}
        >
          <Flex direction="column" gap={8}>
            <span
              style={{ fontSize: 12, color: 'var(--pt-secondary)' }}
              title={worktreeBase?.locator}
            >
              {worktreeBase?.label}
            </span>
            <TextField
              data-pt-agent-workspace-worktree-name
              autoFocus
              value={worktreeName}
              placeholder={t('chat.input.workspace.worktreeNamePlaceholder')}
              aria-label={t('chat.input.workspace.worktreeNamePlaceholder')}
              maxLength={64}
              onChange={(event) => setWorktreeName(event.target.value)}
              onEnter={createWorktree}
            />
            <span style={{ fontSize: 11, color: 'var(--pt-muted)' }}>
              {t('chat.input.workspace.sessionScope')}
            </span>
          </Flex>
        </Dialog>
      )}
      <RememberedGrantsModal open={grantsOpen} onClose={() => setGrantsOpen(false)} />
    </>
  );
}
