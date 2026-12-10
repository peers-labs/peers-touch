import type { MessageArtifact, MessageArtifactKind } from '../../../../store/chat';
import type { ChatFileArtifact } from '../../../../store/chatArtifacts';
import { ToolArtifactRole } from '../../../../gen/proto/domain/agent/agent_pb';

/**
 * Conversation-file projection for the Workbench Files dock (B1).
 *
 * Two reactive sources describe files delivered inside the current
 * conversation:
 *  - fence-parsed {@link MessageArtifact}s carried by assistant messages; the
 *    full content already lives in the message projection and opens through the
 *    local preview dialog;
 *  - server-backed {@link ChatFileArtifact}s from the chatArtifacts store,
 *    which are authoritative Station receipts and open through the portal
 *    artifact detail view.
 *
 * This module only aggregates and de-duplicates the two sources. The React
 * layer owns i18n composition and the open actions so the projection stays
 * framework-free and unit-testable.
 */

export type ConversationFileAction = 'messagePreview' | 'turnDetail';

export interface ConversationFileEntry {
  /** Stable React key, source-prefixed so the two id namespaces never collide. */
  key: string;
  /** Which open path the row should invoke. */
  action: ConversationFileAction;
  /** Icon family consumed by the dock row glyph mapping. */
  icon: MessageArtifactKind | 'image';
  /**
   * Meaningful display name derived from the deliverable (for example the
   * title line of a plain-text document). An empty string means the UI should
   * compose the localized `chat.message.artifact.itemTitle` label from
   * {@link titleKind}/{@link itemIndex}/{@link language}.
   */
  name: string;
  /** Artifact kind used by the itemTitle fallback label. */
  titleKind: MessageArtifactKind;
  /** 1-based ordinal among fence entries, used by the itemTitle fallback. */
  itemIndex: number;
  /** Fence language tag (e.g. `text`, `ts`, `markdown`). */
  language?: string;
  sourceKind: 'message' | 'turn';
  /** First 8 characters of the source message/turn id for the meta line. */
  sourceShortId: string;
  createdAt: number;
  /** Present when the row originates from a fence artifact. */
  messageArtifact: MessageArtifact | null;
  /** Present when the row originates from a TurnArtifact. */
  turnArtifact: ChatFileArtifact | null;
}

export interface BuildConversationFileEntriesInput {
  messageArtifacts: readonly MessageArtifact[];
  turnArtifacts: readonly ChatFileArtifact[];
}

const PLAIN_TEXT_LANGUAGES = new Set([
  '',
  'text',
  'txt',
  'plaintext',
  'plain-text',
  'plain_text',
  'markdown',
  'md',
  'mdx',
]);

const TITLE_LINE_MAX_LENGTH = 48;
const ILLEGAL_NAME_CHARS = /[\\/:*?"<>|`\r\n\t]/;

const STRUCTURED_EXTENSIONS = new Set(['json', 'yaml', 'yml', 'toml', 'xml', 'csv']);
const DIAGRAM_EXTENSIONS = new Set(['mermaid', 'plantuml', 'dot']);
const DOCUMENT_EXTENSIONS = new Set(['md', 'markdown', 'txt', 'text', 'rtf', 'doc', 'docx', 'pdf']);
const IMAGE_MIME_PREFIX = 'image/';

/**
 * Derive a human-readable title from a fence artifact without inventing a
 * file name: for plain-text/markdown documents the first non-empty line is
 * usually the deliverable title (for example `静夜思`). A long prose line or a
 * line containing file-name-illegal characters falls back to the localized
 * type/index label instead of producing a fake name.
 */
export function deriveConversationFileName(artifact: MessageArtifact): string {
  if (artifact.kind !== 'document'
    || !PLAIN_TEXT_LANGUAGES.has((artifact.language ?? '').trim().toLowerCase())) {
    return '';
  }
  const firstLine = artifact.content.split(/\r?\n/, 1)[0]?.trim() ?? '';
  const titleLine = firstLine.replace(/^#{1,6}\s+/, '').trim();
  if (!titleLine || titleLine.length > TITLE_LINE_MAX_LENGTH) return '';
  if (ILLEGAL_NAME_CHARS.test(titleLine)) return '';
  return titleLine;
}

/** Map a server TurnArtifact to the same icon family as in-message artifacts. */
export function conversationIconForTurnArtifact(
  artifact: ChatFileArtifact,
): ConversationFileEntry['icon'] {
  if (artifact.kind === 'image' || (artifact.mimeType ?? '').startsWith(IMAGE_MIME_PREFIX)) {
    return 'image';
  }
  // lastIndexOf('.') distinguishes an extensionless name (`README`) from a
  // name whose final dot segment is an extension (`utils.ts`).
  const dotIndex = artifact.name.lastIndexOf('.');
  const extension = dotIndex >= 0 ? artifact.name.slice(dotIndex + 1).trim().toLowerCase() : '';
  if (STRUCTURED_EXTENSIONS.has(extension)) return 'structured';
  if (DIAGRAM_EXTENSIONS.has(extension)) return 'diagram';
  if (DOCUMENT_EXTENSIONS.has(extension)) return 'document';
  // Any other non-empty extension is treated as runnable/code; extensionless
  // receipts default to the document glyph.
  return extension ? 'code' : 'document';
}

/**
 * Aggregate conversation fence artifacts and server TurnArtifacts into dock
 * rows.
 *
 * Dedup rules:
 *  - fence rows are unique by {@link MessageArtifact.id};
 *  - turn rows are unique by {@link ChatFileArtifact.id};
 *  - names are display metadata, not cross-source identity. A message fence
 *    and a Station file receipt may have the same title but different bytes or
 *    belong to different turns; neither may hide the other without provenance.
 *
 * Rows are sorted newest-first with a stable sort preserving narrative order
 * for equal timestamps.
 */
export function buildConversationFileEntries({
  messageArtifacts,
  turnArtifacts,
}: BuildConversationFileEntriesInput): ConversationFileEntry[] {
  const entries: ConversationFileEntry[] = [];
  const fenceIds = new Set<string>();

  let fenceOrdinal = 0;
  for (const artifact of messageArtifacts) {
    if (!artifact || typeof artifact.id !== 'string' || fenceIds.has(artifact.id)) continue;
    fenceIds.add(artifact.id);
    fenceOrdinal += 1;

    const name = deriveConversationFileName(artifact);
    entries.push({
      key: `fence:${artifact.id}`,
      action: 'messagePreview',
      icon: artifact.kind,
      name,
      titleKind: artifact.kind,
      itemIndex: fenceOrdinal,
      language: artifact.language,
      sourceKind: 'message',
      sourceShortId: artifact.messageId.slice(0, 8),
      createdAt: artifact.createdAt || 0,
      messageArtifact: artifact,
      turnArtifact: null,
    });
  }

  const turnIds = new Set<string>();
  for (const artifact of turnArtifacts) {
    if (!artifact || typeof artifact.id !== 'string' || turnIds.has(artifact.id)) continue;
    // BEFORE snapshots remain inspection resources, not produced files.
    if (artifact.toolSource?.role === ToolArtifactRole.BEFORE
      || artifact.nativeSource?.role === ToolArtifactRole.BEFORE) continue;
    turnIds.add(artifact.id);

    entries.push({
      key: `turn:${artifact.id}`,
      action: 'turnDetail',
      icon: conversationIconForTurnArtifact(artifact),
      name: artifact.name ?? '',
      titleKind: 'document',
      itemIndex: 0,
      sourceKind: 'turn',
      sourceShortId: (artifact.turnId || '').slice(0, 8),
      createdAt: artifact.createdAt || 0,
      messageArtifact: null,
      turnArtifact: artifact,
    });
  }

  return entries.sort((a, b) => b.createdAt - a.createdAt);
}
