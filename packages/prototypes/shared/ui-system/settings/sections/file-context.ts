/** Read-only associations to existing prototype objects, separate from file authorization. */
import { CONVERSATIONS, PEOPLE, VIEWER_NAME } from '../../chat/chat-data';
import { MOMENT_SEEDS } from '../../moments/moments-data';
import type { Translate } from '../../prefs';

export type FileContextKind = 'group' | 'user' | 'post';
export type FileContextRef = { kind: FileContextKind; id: string };
export type FileContext = FileContextRef & { name: string };
export const SELF_FILE_CONTEXT: FileContextRef = { kind: 'user', id: 'self' };
function postTitle(text: string) {
  const firstSentence = text.split(/[。！？\n]/)[0];
  return firstSentence.length > 28 ? `${firstSentence.slice(0, 28)}…` : firstSentence;
}
export const FILE_CONTEXTS: readonly FileContext[] = [
  ...CONVERSATIONS.filter(item => item.kind === 'group').map(item => ({ kind: 'group' as const, id: item.id, name: item.name })),
  { kind: 'user', id: 'self', name: VIEWER_NAME },
  ...PEOPLE.map(item => ({ kind: 'user' as const, id: item.id, name: item.name })),
  ...MOMENT_SEEDS.map(item => ({ kind: 'post' as const, id: item.id, name: `${item.author} · ${postTitle(item.text)}` })),
];
export function fileContextKey(context: FileContextRef) { return `${context.kind}:${context.id}`; }
export function fileContextName(context: FileContextRef, t: Translate) {
  if (context.kind === 'user' && context.id === 'self') return t('fileBrowser.me', { name: VIEWER_NAME });
  return FILE_CONTEXTS.find(item => item.kind === context.kind && item.id === context.id)?.name
    ?? t('fileBrowser.unavailableContext', { kind: t(`fileBrowser.context.${context.kind}`) });
}
export function fileContextLabel(context: FileContextRef, t: Translate) {
  return `${t(`fileBrowser.context.${context.kind}`)} · ${fileContextName(context, t)}`;
}
export function matchesFileContext(contexts: readonly FileContextRef[], filter: string) {
  return filter === 'all' || contexts.some(context => filter === `kind:${context.kind}` || filter === fileContextKey(context));
}
