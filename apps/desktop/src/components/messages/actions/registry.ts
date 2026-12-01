import { Copy, Pencil, Trash2, RefreshCw, RotateCcw, GitBranch, ChevronRight, Eraser, Languages, MessageSquareMore, Download, Forward, Activity } from 'lucide-react';
import type { MessageActionDef, MessageActionContext } from './types';
import type { ChatMessage } from '../../../store/chat';
import { isActiveOperation } from '../../../store/streaming';

export function hasUnknownToolSideEffect(message: Pick<ChatMessage, 'toolCalls'>): boolean {
  return message.toolCalls?.some((tool) => tool.status === 'unknown_side_effect') === true;
}

export function buildMessageActions(ctx: MessageActionContext): {
  primary: MessageActionDef[];
  menu: MessageActionDef[];
} {
  const { message, operation } = ctx;
  const isActive = isActiveOperation(operation);

  if (message.role === 'assistant' && hasUnknownToolSideEffect(message)) {
    return {
      primary: !isActive && !message.loading && message.turnId && ctx.onTurnDetails
        ? [{
          key: 'turnDetails',
          label: 'chat.message.action.inspectReceipt',
          icon: Activity,
          onClick: ctx.onTurnDetails,
        }]
        : [],
      menu: [
        { key: 'copy', label: 'chat.message.action.copy', icon: Copy, onClick: ctx.onCopy, hidden: !message.content },
      ],
    };
  }

  if (
    operation?.runState === 'recovery_failed'
    && (!message.turnId || message.turnId === operation.turnId)
  ) {
    return {
      primary: [
        {
          key: 'retryRecovery',
          label: 'chat.message.action.retryRecovery',
          icon: RotateCcw,
          onClick: ctx.onRetryRecovery,
        },
        {
          key: 'reloadSnapshot',
          label: 'chat.message.action.reloadSnapshot',
          icon: RefreshCw,
          onClick: ctx.onReloadSnapshot,
        },
      ],
      menu: [
        {
          key: 'copy',
          label: 'chat.message.action.copy',
          icon: Copy,
          onClick: ctx.onCopy,
          hidden: !message.content,
        },
      ],
    };
  }

  if (isActive || message.loading) {
    return { primary: [], menu: [] };
  }

  if (message.role === 'user') {
    return buildUserActions(ctx);
  }

  if (message.role === 'assistant') {
    if (message.error) {
      return buildAssistantErrorActions(ctx);
    }
    return buildAssistantActions(ctx);
  }

  return {
    primary: [{ key: 'copy', label: 'chat.message.action.copy', icon: Copy, onClick: ctx.onCopy }],
    menu: [],
  };
}

function buildUserActions(ctx: MessageActionContext): { primary: MessageActionDef[]; menu: MessageActionDef[] } {
  return {
    primary: [
      { key: 'copy', label: 'chat.message.action.copy', icon: Copy, onClick: ctx.onCopy },
      { key: 'edit', label: 'chat.message.action.edit', icon: Pencil, onClick: ctx.onEdit },
    ],
    menu: [
      { key: 'regenerate', label: 'chat.message.action.regenerate', icon: RefreshCw, onClick: ctx.onRegenerate },
      { key: 'forward', label: 'chat.message.action.forward', icon: Forward, onClick: ctx.onForward },
      { key: 'delete', label: 'chat.message.action.delete', icon: Trash2, danger: true, onClick: ctx.onDelete },
    ],
  };
}

function buildAssistantActions(ctx: MessageActionContext): { primary: MessageActionDef[]; menu: MessageActionDef[] } {
  return {
    primary: [
      { key: 'copy', label: 'chat.message.action.copy', icon: Copy, onClick: ctx.onCopy },
      { key: 'regenerate', label: 'chat.message.action.regenerate', icon: RefreshCw, onClick: ctx.onRegenerate },
    ],
    menu: [
      { key: 'branch', label: 'chat.message.action.branch', icon: GitBranch, onClick: ctx.onBranch },
      { key: 'thread', label: 'chat.message.action.thread', icon: MessageSquareMore, onClick: ctx.onThread },
      { key: 'turnDetails', label: 'chat.message.action.turnDetails', icon: Activity, onClick: ctx.onTurnDetails ?? (() => {}), hidden: !ctx.message.turnId || !ctx.onTurnDetails },
      { key: 'continue', label: 'chat.message.action.continue', icon: ChevronRight, onClick: ctx.onContinue },
      { key: 'translate', label: 'chat.message.action.translate', icon: Languages, onClick: ctx.onTranslate },
      { key: 'export', label: 'chat.message.action.export', icon: Download, onClick: ctx.onExport },
      ...(ctx.artifactActions ?? []),
      { key: 'forward', label: 'chat.message.action.forward', icon: Forward, onClick: ctx.onForward },
      { key: 'delAndRegenerate', label: 'chat.message.action.delAndRegenerate', icon: Eraser, onClick: ctx.onDeleteAndRegenerate },
      { key: 'delete', label: 'chat.message.action.delete', icon: Trash2, danger: true, onClick: ctx.onDelete },
    ],
  };
}

function buildAssistantErrorActions(ctx: MessageActionContext): { primary: MessageActionDef[]; menu: MessageActionDef[] } {
  if (ctx.message.typedError?.retryable === false) {
    return {
      primary: [
        { key: 'delete', label: 'chat.message.action.delete', icon: Trash2, danger: true, onClick: ctx.onDelete },
      ],
      menu: [
        { key: 'copy', label: 'chat.message.action.copy', icon: Copy, onClick: ctx.onCopy, hidden: !ctx.message.content },
      ],
    };
  }
  return {
    primary: [
      { key: 'retry', label: 'chat.message.action.retry', icon: RotateCcw, onClick: ctx.onRetry },
      { key: 'delete', label: 'chat.message.action.delete', icon: Trash2, danger: true, onClick: ctx.onDelete },
    ],
    menu: [
      { key: 'copy', label: 'chat.message.action.copy', icon: Copy, onClick: ctx.onCopy, hidden: !ctx.message.content },
    ],
  };
}
