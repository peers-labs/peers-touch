/**
 * ChatFeature — full chat surface for the north-star frame. Owns the
 * session/contact/message state once held inline by DesignDirections and
 * adds the increment 10 catalog layer: chats/contacts sub-navigation,
 * friend requests, contact detail, unified search and group creation.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { MessagesSquare } from 'lucide-react';
import { Empty, geometry, useDrawerAssembly, drawerPolicy, ResizeHandle } from '@peers-touch/ui';
import { ChatRail } from './ChatRail';
import { ConversationWorkingSet } from './conversation-working-state';
import { ConversationView } from './ConversationView';
import { CreateGroupDialog, PickPersonDialog } from './ChatDialogs';
import type { CallDirection, CallKind } from './CallOverlay';
import {
  CONVERSATIONS, FEDERATION_DIRECTORY, FRIEND_REQUESTS, PEOPLE, SEED_MESSAGES, SELF_DIRECT_ID,
  VIEWER_NAME, VIEWER_TONE,
  type ChatMessage, type Conversation, type FriendRequest, type Person,
} from './chat-data';
import { usePrefs, makeTranslate, locTag } from '../prefs';
import { applyViewerReaction, emptyReactionState, type ReactionKind } from '../../chat-domain';
import './chat.css';
import type { AnchorRequest, ChatProjectionInput } from '../search/search-replay.types';

const DELIVERY_DELAY_MS = 700;
const RETRY_DELAY_MS = 900;
const TYPING_MS = 1800;

export type ChatNavigationRequest =
  | ({ nonce: number; kind: 'conversation'; conversationId: string; messageId?: string }
    & { replay?: ChatReplayNavigation })
  | ({ nonce: number; kind: 'thread'; conversationId: string; rootId: string; replyId: string }
    & { replay?: ChatReplayNavigation })
  | { nonce: number; kind: 'person'; personId: string };

type ChatReplayNavigation = {
  captureId: string; generation: number; actorId: string; activationId: string; objectKey: string;
  originalRequestId?: string; frameId: string; readRequestId?: string; rowKey: string;
};

/** Select one already admitted original window; never merge by conversation ID. */
export function selectMessagingWindow(
  input: ChatProjectionInput | undefined, request: ChatNavigationRequest | null | undefined,
  cancelledOpenId?: number | null,
) {
  if (!input || !request || request.kind === 'person' || request.nonce === cancelledOpenId) return undefined;
  const binding = request.replay;
  if (!binding || input.captureId !== binding.captureId || input.generation !== binding.generation
    || input.actorId !== binding.actorId || input.activationId !== binding.activationId) return undefined;
  const matches = input.objects.filter(object => object.objectKey === binding.objectKey
    && object.actorId === input.actorId && object.activationId === input.activationId
    && object.conversation.id === request.conversationId);
  if (matches.length !== 1) return undefined;
  const object = matches[0];
  if (input.native) {
    const contexts = object.openedBy?.filter(context =>
      context.originalRequestId === binding.originalRequestId && context.frameId === binding.frameId
      && context.readRequestId === binding.readRequestId && context.rowKey === binding.rowKey
      && context.destination.kind === request.kind
      && context.destination.conversationId === request.conversationId
      && (context.destination.kind === 'thread' && request.kind === 'thread'
        ? context.destination.rootId === request.rootId && context.destination.replyId === request.replyId
        : context.destination.kind === 'conversation' && request.kind === 'conversation'
          && context.destination.messageId === request.messageId));
    if (contexts?.length !== 1) return undefined;
  } else if (object.openedBy || binding.originalRequestId !== undefined) return undefined;
  const anchorId = request.kind === 'thread' ? request.rootId : request.messageId;
  if (anchorId && !object.messages.some(message => message.id === anchorId)) return undefined;
  if (request.kind === 'thread' && !object.threads[request.rootId]?.some(reply => reply.id === request.replyId)) {
    return undefined;
  }
  return object;
}

export function ChatFeature({ navigation, newChatSignal = 0, onUnreadTotal,
  onOpenMomentsProfile, onOpenMoment, projection, cancelledOpenId, onAnchorReady, onSearchReturn }: {
  navigation?: ChatNavigationRequest | null;
  /** Increments to open the find-people picker (shell ⌘N shortcut). */
  newChatSignal?: number;
  onUnreadTotal?: (total: number) => void;
  /** Identity-card cross-surface navigation into moments. */
  onOpenMomentsProfile?: (name: string) => void;
  onOpenMoment?: (momentId: string) => void;
  projection?: ChatProjectionInput;
  cancelledOpenId?: number | null;
  onAnchorReady?: (requestId: number, anchor: HTMLElement) => void;
  onSearchReturn?: () => void;
}) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const [tab, setTab] = useState<'chats' | 'contacts'>('chats');
  const assembly = useDrawerAssembly();
  const workingSet = useRef(new ConversationWorkingSet());
  useEffect(() => () => workingSet.current.dispose(), []);
  const [sessions, setSessions] = useState<Conversation[]>(CONVERSATIONS);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messagesByConv, setMessagesByConv] = useState<Record<string, ChatMessage[]>>(SEED_MESSAGES);
  const [requests, setRequests] = useState<FriendRequest[]>(FRIEND_REQUESTS);
  const [failedRequests, setFailedRequests] = useState<Set<string>>(new Set());
  const [removedContacts, setRemovedContacts] = useState<Set<string>>(new Set());

  const [pickerOpen, setPickerOpen] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);
  const [call, setCall] = useState<{ conversationId: string; kind: CallKind; direction: CallDirection; multi?: boolean } | null>(null);
  const [typingConvId, setTypingConvId] = useState<string | null>(null);
  const timersRef = useRef<number[]>([]);
  const installedProjection = useRef<string | null>(null);
  const installedWindows = useRef(new Map<string, string>());
  const lastNavNonce = useRef(0);
  const [anchorRequest, setAnchorRequest] = useState<AnchorRequest | null>(null);
  const liveAnchorRequest = useRef(anchorRequest);
  liveAnchorRequest.current = anchorRequest;
  const completeAnchor = (requestId: number, anchor: HTMLElement) => {
    if (liveAnchorRequest.current?.requestId !== requestId) return;
    liveAnchorRequest.current = null;
    setAnchorRequest(null);
    onAnchorReady?.(requestId, anchor);
  };
  useLayoutEffect(() => {
    if (anchorRequest && anchorRequest.requestId === cancelledOpenId) {
      setAnchorRequest(null);
      assembly.setLeaf(null);
    }
  }, [cancelledOpenId, anchorRequest]);
  useLayoutEffect(() => {
    const key = projection ? JSON.stringify([
      projection.captureId, projection.generation, projection.actorId, projection.activationId,
    ]) : null;
    if (key === installedProjection.current) return;
    installedProjection.current = key;
    timersRef.current.forEach(timer => window.clearTimeout(timer));
    timersRef.current = [];
    workingSet.current.dispose();
    workingSet.current = new ConversationWorkingSet();
    installedWindows.current.clear();
    lastNavNonce.current = 0;
    setAnchorRequest(null);
    setSelectedId(null);
    setCall(null);
    setTypingConvId(null);
    if (projection) {
      // The rail has one identity per conversation. Its selected entry and
      // reading window are replaced together by the actual navigation below.
      const conversations = new Map<string, Conversation>();
      for (const object of projection.objects)
        if (!conversations.has(object.conversation.id)) conversations.set(object.conversation.id, object.conversation);
      setSessions([...conversations.values()]);
      setMessagesByConv({});
    } else {
      setSessions(CONVERSATIONS);
      setMessagesByConv(SEED_MESSAGES);
    }
  }, [projection]);

  useEffect(() => () => {
    timersRef.current.forEach(timer => window.clearTimeout(timer));
    timersRef.current = [];
  }, []);

  const later = (fn: () => void, ms: number) => {
    const timer = window.setTimeout(fn, ms);
    timersRef.current.push(timer);
  };

  const selectedConversation = sessions.find(c => c.id === selectedId) ?? null;
  // Selection owns business identity; opening owns the guide. Back keeps
  // the selected conversation and composer alive instead of deleting them.
  useLayoutEffect(() => {
    if (selectedId) assembly.reveal();
    // Selection changes alone request reveal, never a frame-size change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);
  const peoplePool = useMemo(() => [...PEOPLE, ...sessions
    .filter(c => c.kind === 'person')
    .map(c => ({ id: c.id, name: c.name, tone: c.tone, station: t('search.recentStation'), bio: c.last }))],
  // t is stable per locale; sessions drive the pool contents.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [sessions, prefs.locale]);
  const friends = PEOPLE.filter(p => p.station === '本站' && !removedContacts.has(p.id));
  const groupSessions = useMemo(() => sessions.filter(c => c.kind === 'group'), [sessions]);
  const unreadTotal = useMemo(() => sessions.reduce((sum, c) => sum + c.unread, 0), [sessions]);

  // Report the aggregate unread count to the shell for the outer-rail badge.
  useEffect(() => { onUnreadTotal?.(unreadTotal); }, [unreadTotal, onUnreadTotal]);

  // Shell shortcut (⌘/Ctrl+N): route to chats and summon the find-people picker.
  useEffect(() => {
    if (newChatSignal > 0) {
      setTab('chats');
      setPickerOpen(true);
    }
  }, [newChatSignal]);

  const togglePin = (id: string) => setSessions(list =>
    list.map(c => c.id === id ? { ...c, pinned: !c.pinned } : c));
  const toggleMute = (id: string) => setSessions(list =>
    list.map(c => c.id === id ? { ...c, muted: !c.muted } : c));

  const markAsRead = (id: string) => setSessions(list =>
    list.map(c => c.id === id ? { ...c, unread: 0 } : c));

  // External navigation (global search result): open conversation/person.
  useLayoutEffect(() => {
    if (!navigation || navigation.nonce === cancelledOpenId || navigation.nonce === lastNavNonce.current) return;
    const window = projection ? selectMessagingWindow(projection, navigation, cancelledOpenId) : undefined;
    if (projection && !window) return;
    setTab('chats');
    if (navigation.kind === 'conversation' || navigation.kind === 'thread') {
      if (window || sessions.some(c => c.id === navigation.conversationId)) {
        if (window) {
          setSessions(current => current.map(conversation =>
            conversation.id === window.conversation.id ? window.conversation : conversation));
          if (installedWindows.current.get(window.conversation.id) !== window.objectKey) {
            setMessagesByConv(current => ({ ...current, [window.conversation.id]: window.messages }));
            workingSet.current.get(window.conversation.id).installThreads(window.threads);
            installedWindows.current.set(window.conversation.id, window.objectKey);
          }
        }
        lastNavNonce.current = navigation.nonce;
        setSelectedId(navigation.conversationId);
        if (!projection) markAsRead(navigation.conversationId);
        assembly.reveal();
        setAnchorRequest(navigation.kind === 'thread'
          ? { requestId: navigation.nonce, rootId: navigation.rootId, replyId: navigation.replyId }
          : { requestId: navigation.nonce, messageId: navigation.messageId });
      }
    } else {
      lastNavNonce.current = navigation.nonce;
      const person = PEOPLE.find(p => p.id === navigation.personId);
      if (person) openPerson(person);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigation, sessions, projection, cancelledOpenId]);

  const hideConversation = (id: string) => {
    setSessions(list => list.filter(c => c.id !== id));
    if (selectedId === id) { assembly.retireTask(); setSelectedId(null); }
  };
  const deleteConversation = (id: string) => {
    workingSet.current.drop(id);
    setSessions(list => list.filter(c => c.id !== id));
    setMessagesByConv(map => {
      const next = { ...map };
      delete next[id];
      return next;
    });
    if (selectedId === id) { assembly.retireTask(); setSelectedId(null); }
  };

  const clearMessages = (id: string) =>
    setMessagesByConv(map => ({ ...map, [id]: [] }));

  // Group display name is local-only in the prototype; it flows to the rail
  // row, the header and the profile from the single sessions state.
  const renameConversation = (id: string, name: string) => {
    const next = name.trim();
    if (!next) return;
    setSessions(list => list.map(c => (c.id === id ? { ...c, name: next } : c)));
  };

  // Detail-panel group administration (desktop ChatDetailPanel parity; all
  // mutations are local prototype state).
  const patchConversation = (id: string, patch: Partial<Conversation>) =>
    setSessions(list => list.map(c => (c.id === id ? { ...c, ...patch } : c)));
  const setGroupAvatarImage = (id: string, avatarImage: string) => patchConversation(id, { avatarImage });
  const setMyNickname = (id: string, myNickname: string) => patchConversation(id, { myNickname: myNickname.trim() || undefined });
  const setChatBackground = (id: string, background: string, backgroundImage?: string) =>
    patchConversation(id, { background, backgroundImage });
  // Service messages are the group's birth/death ledger: every membership
  // change enters the message stream (the seed already authors join
  // notices the same way), so member lifecycle is never silent.
  const appendService = (conversationId: string, text: string) =>
    setMessagesByConv(map => ({ ...map, [conversationId]: [
      ...(map[conversationId] ?? []),
      { id: `local-svc-${Date.now()}-${Math.round(Math.random() * 1e4)}`,
        from: 'peer' as const, kind: 'service' as const, text,
        at: new Date().toLocaleTimeString(locTag(prefs.locale), { hour: '2-digit', minute: '2-digit' }), ts: Date.now() },
    ] }));

  const addGroupMembers = (id: string, added: { name: string; tone: string }[]) => {
    // Resolve genuinely-new members from the current render state first;
    // never run side effects inside a setState updater (StrictMode double
    // invocation would duplicate the service notices).
    const group = sessions.find(c => c.id === id);
    if (!group || group.kind !== 'group') return;
    const existing = new Set((group.members ?? []).map(m => m.name));
    const fresh = added
      .filter(m => !existing.has(m.name))
      .map(m => ({ ...m, role: 'member' as const }));
    if (!fresh.length) return;
    setSessions(list => list.map(c =>
      c.id === id ? { ...c, members: [...(c.members ?? []), ...fresh] } : c));
    fresh.forEach(m => appendService(id, t('group.memberJoined', { name: m.name, by: VIEWER_NAME })));
  };
  const removeGroupMember = (id: string, name: string) => {
    setSessions(list => list.map(c => c.id === id
      ? { ...c, members: (c.members ?? []).filter(m => m.name !== name) }
      : c));
    appendService(id, t('group.memberRemoved', { name }));
  };
  const setGroupMemberRole = (id: string, name: string, role: 'owner' | 'admin' | 'member') =>
    setSessions(list => list.map(c => {
      if (c.id !== id) return c;
      // Owner is unique: promoting/transferring demotes the current owner to member.
      const members = (c.members ?? []).map(m => {
        if (m.name === name) return { ...m, role };
        if (role === 'owner' && m.role === 'owner') return { ...m, role: 'member' as const };
        return m;
      });
      return { ...c, members };
    }));
  // Leaving/dissolving both end the viewer's relationship with the group:
  // the conversation leaves the local list (and closes if open), so a
  // non-member can never keep managing a group they quit. Dissolve is the
  // owner command (all members lose access); leave is a member command.
  const dissolveGroup = (id: string) => deleteConversation(id);
  const leaveGroup = (id: string) => deleteConversation(id);

  const sendMessage = (payload: {
    text: string;
    attachments: ChatMessage['attachments'];
    voice: { url: string; durationSeconds: number } | null;
    replyTo?: { who: string; text: string };
    editId?: string;
  }) => {
    if (!selectedId) return;

    if (payload.editId) {
      editMessage(selectedId, payload.editId, payload.text);
      return;
    }

    const now = new Date().toLocaleTimeString(locTag(prefs.locale), { hour: '2-digit', minute: '2-digit' });
    const ts = Date.now();
    const msg: ChatMessage = payload.voice
      ? {
          id: `local-${ts}`, from: 'me', text: '',
          at: now, ts, kind: 'voice', status: 'delivered',
          voiceUrl: payload.voice.url, voiceSeconds: payload.voice.durationSeconds,
          replyTo: payload.replyTo,
        }
      : {
          id: `local-${ts}`, from: 'me', text: payload.text,
          at: now, ts, status: 'sending',
          attachments: payload.attachments,
          kind: payload.attachments?.some(a => a.kind === 'image') ? 'image' : 'text',
          replyTo: payload.replyTo,
        };
    setMessagesByConv(map => ({ ...map, [selectedId]: [...(map[selectedId] ?? []), msg] }));
    setSessions(list => list.map(c => {
      if (c.id !== selectedId) return c;
      const last = payload.voice ? t('preview.voice')
        : payload.attachments && payload.attachments.length > 0
          ? payload.text || `[${payload.attachments.some(a => a.kind === 'image') ? t('preview.imageBare') : t('preview.fileBare')}]`
          : payload.text;
      return { ...c, last, lastTs: ts };
    }));

    // Local delivery simulation: sending → delivered. Voice is recorded live
    // from a granted device, so it lands already delivered.
    if (!payload.voice) {
      later(() => patchMessage(selectedId, msg.id, { status: 'delivered' }), DELIVERY_DELAY_MS);
    }

    // Online friends briefly show "typing…" after a send (production = SSE).
    const conv = sessions.find(c => c.id === selectedId);
    if (conv?.kind === 'person' && conv.online) {
      setTypingConvId(selectedId);
      later(() => setTypingConvId(current => (current === selectedId ? null : current)), TYPING_MS);
    }
  };

  const openPerson = (person: Person) => {
    const existing = sessions.find(c => c.kind === 'person' && (c.id === person.id || c.name === person.name));
    if (existing) {
      setSelectedId(existing.id);
    } else {
      const id = `cv-${person.id}`;
      setSessions(list => [{
        id, name: person.name, last: t('conv.start'), lastAt: t('time.justNow'), unread: 0,
        tone: person.tone, kind: 'person',
      }, ...list]);
      setSelectedId(id);
    }
    setTab('chats');
  };

  const openGroup = (id: string) => {
    setSelectedId(id);
    setTab('chats');
    markAsRead(id);
  };

  // Saved Messages: the singleton one-member Direct. Created once on first
  // open (idempotent id), never federated, never unread; display name resolves
  // at render time to the localized savedMessages fallback.
  const openSelfDirect = () => {
    setSessions(list => list.some(c => c.id === SELF_DIRECT_ID)
      ? list
      : [{
          id: SELF_DIRECT_ID, name: '', last: '', lastAt: '', lastTs: 0, unread: 0,
          tone: VIEWER_TONE, kind: 'person', selfDirect: true,
        }, ...list]);
    setSelectedId(SELF_DIRECT_ID);
    setTab('chats');
  };

  const acceptRequest = (id: string) => {
    // One transient failure, then success — mirrors desktop request error/retry.
    if (!failedRequests.has(id)) {
      setFailedRequests(prev => new Set(prev).add(id));
      setRequests(list => list.map(r => r.id === id ? { ...r } : r));
      return;
    }
    setRequests(list => list.map(r => r.id === id ? { ...r, state: 'accepted' } : r));
    setFailedRequests(prev => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };
  const rejectRequest = (id: string) =>
    setRequests(list => list.map(r => r.id === id ? { ...r, state: 'rejected' } : r));

  const cancelRequest = (id: string) =>
    setRequests(list => list.filter(r => r.id !== id));

  // Settled history records are a local log; deleting just drops the row.
  const deleteRequestRecord = (id: string) =>
    setRequests(list => list.filter(r => r.id !== id));

  // Contact removal is local-only in the prototype; chat history is kept.
  const removeContact = (id: string) =>
    setRemovedContacts(prev => new Set(prev).add(id));

  const reactToMessage = (messageId: string, kind: ReactionKind) => {
    if (!selectedId) return;
    setMessagesByConv(map => ({
      ...map,
      [selectedId]: applyViewerReaction(map[selectedId] ?? [], messageId, kind),
    }));
  };

  const patchMessage = (conversationId: string, messageId: string, patch: Partial<ChatMessage>) => {
    setMessagesByConv(map => ({
      ...map,
      [conversationId]: (map[conversationId] ?? []).map(message =>
        message.id === messageId ? { ...message, ...patch } : message),
    }));
  };

  const editMessage = (conversationId: string, messageId: string, text: string) => {
    patchMessage(conversationId, messageId, { text, edited: true });
    setSessions(list => list.map(c => c.id === conversationId ? { ...c, last: text } : c));
  };

  const recallMessage = (conversationId: string, messageId: string) => {
    patchMessage(conversationId, messageId, {
      recalled: true, text: '', attachments: [], link: undefined,
      reactions: emptyReactionState(),
    });
  };

  const pinMessage = (conversationId: string, messageId: string) => {
    setMessagesByConv(map => ({
      ...map,
      [conversationId]: (map[conversationId] ?? []).map(message =>
        message.id === messageId ? { ...message, pinned: !message.pinned } : message),
    }));
  };

  // Personal, device-local bookmark; never leaves this viewer's client.
  const markMessageForLater = (conversationId: string, messageId: string) => {
    setMessagesByConv(map => ({
      ...map,
      [conversationId]: (map[conversationId] ?? []).map(message =>
        message.id === messageId ? { ...message, markedForLater: !message.markedForLater } : message),
    }));
  };

  const retryMessage = (conversationId: string, messageId: string) => {
    patchMessage(conversationId, messageId, { status: 'sending' });
    later(() => patchMessage(conversationId, messageId, { status: 'delivered' }), RETRY_DELAY_MS);
  };

  // HideMessageForActorIntent semantics: removal is local to this viewer only.
  const hideMessages = (messageIds: string[]) => {
    if (!selectedId || messageIds.length === 0) return;
    const hidden = new Set(messageIds);
    setMessagesByConv(map => ({ ...map, [selectedId]: (map[selectedId] ?? []).filter(m => !hidden.has(m.id)) }));
  };
  const forwardMessages = (messagesToForward: ChatMessage[], conversationId: string) => {
    if (messagesToForward.length === 0) return;
    const stamp = new Date().toLocaleTimeString(locTag(prefs.locale), { hour: '2-digit', minute: '2-digit' });
    const forwarded = messagesToForward.map((message, index) => ({
      id: `local-fwd-${Date.now()}-${index}`, from: 'me' as const,
      text: `${t('preview.forwardPrefix')}${message.text}`,
      at: stamp,
    }));
    setMessagesByConv(map => ({ ...map, [conversationId]: [...(map[conversationId] ?? []), ...forwarded] }));
    setSessions(list => list.map(c => c.id === conversationId ? { ...c, last: forwarded[forwarded.length - 1].text } : c));
  };

  const createGroup = (group: Conversation) => {
    setSessions(list => [group, ...list]);
    setSelectedId(group.id);
    setMessagesByConv(map => ({ ...map, [group.id]: [
      { id: 's1', from: 'peer', kind: 'service',
        text: t('group.createdService', { name: group.name }), at: t('time.justNow') },
    ] }));
    setTab('chats');
  };

  const { pose } = assembly;
  const backToList = assembly.back;
  const expandCatalog = () => {
    assembly.back();
    if (assembly.preferred === drawerPolicy.catalog.compact) {
      assembly.setCatalog(drawerPolicy.catalog.default);
    }
  };
  const showConversation = assembly.open || assembly.navigation > 0;

  return (
    <div ref={assembly.surface} className="sk-chat-feature"
      style={{
        '--sk-catalog-paper': `${pose.paper}px`,
        '--sk-catalog-exposure': `${pose.exposure}px`,
        '--sk-catalog-visible': `${pose.visibleCatalog}px`,
        '--sk-work-width': `${pose.workWidth}px`,
        '--sk-work-x': `${pose.mainX}px`,
      } as CSSProperties}
      data-drawer-assembly="candidate"
      data-compressed={pose.compressed}
      data-work-compact={pose.workToolsCompact}
      data-message-tools={pose.messageToolsBelow ? 'below' : 'beside'}
      data-preferred-width={assembly.preferred}
      data-catalog-rest={assembly.catalogRest}
      data-catalog-phase={assembly.catalogPhase}
      data-catalog-tools={pose.catalogToolsCompact ? 'compact' : 'full'}
      data-catalog-exposure={pose.exposure}
      data-navigation-progress={assembly.navigation}
      data-main-open={assembly.open}
      data-catalog-rows={pose.catalogRowsCompact ? 'compact' : 'full'}
      data-message-layout={prefs.messageLayout}
      data-hide-own-avatar={prefs.messageLayout === 'sides' && prefs.hideOwnAvatarInSides ? 'true' : 'false'}
      data-locale={prefs.locale}
      onKeyDown={event => {
        if (event.key === 'Escape' && !event.defaultPrevented &&
            !(event.target as HTMLElement).closest('.pt-modal-layer') && (assembly.open || assembly.leaf)) {
          event.preventDefault();
          assembly.back();
        }
      }}>
      <div className="sk-catalog-guide" data-drawer-catalog data-drawn={pose.catalogDrawn}
        inert={!pose.catalogInteractive}
        aria-hidden={!pose.catalogInteractive}
        style={{ width: pose.visibleCatalog }}>
      <ChatRail
        compact={pose.catalogRowsCompact}
        toolsCompact={pose.catalogToolsCompact}
        onExpandRail={expandCatalog}
        tab={tab} onTabChange={setTab}
        sessions={sessions} selectedId={selectedId}
        people={peoplePool}
        onSelect={id => { setSelectedId(id); markAsRead(id); assembly.reveal(); }}
        onTogglePin={togglePin} onToggleMute={toggleMute}
        onMarkRead={markAsRead} onHide={hideConversation} onDelete={deleteConversation}
        requests={requests} friends={friends} groups={groupSessions} selectedContactId={null}
        failedRequestIds={failedRequests}
        onAccept={acceptRequest} onReject={rejectRequest} onCancelRequest={cancelRequest}
        onDeleteRequestRecord={deleteRequestRecord} onRemoveContact={removeContact}
        onOpenGroup={openGroup}
        // WeChat parity: tapping a person anywhere (contacts tab, search)
        // opens their conversation directly — no intermediate profile pane.
        onSelectContact={openPerson}
        onFindPeople={() => setPickerOpen(true)}
        onCreateGroup={() => setGroupOpen(true)}
        onOpenSelf={openSelfDirect}
      />
      </div>
      <ResizeHandle
        controller={{
          value: pose.visibleCatalog,
          min: pose.catalogResizeMin,
          max: pose.catalogResizeMax,
          interactive: pose.catalogInteractive,
          dragging: assembly.dragging,
          begin: assembly.beginDrag,
          move: assembly.moveDrag,
          end: cancelled => { if (cancelled) assembly.cancelDrag(); else assembly.finishDrag(); },
          commitBoundary: (next, direction) => assembly.setCatalogBoundary(next, direction),
          reset: () => assembly.setCatalog(drawerPolicy.catalog.default),
        }}
        label={t('rail.aria')}
        hitWidth={geometry.chatRail.resizeHitWidth}
        trackValue={pose.visibleCatalog}
        trackContainerSize={pose.width}
        className="sk-chat-rail-resizer"
        lineClassName="sk-chat-rail-resizer-line"
      />

      <div className="sk-chat-main" data-drawer-work data-conversation-visible={showConversation}
        aria-hidden={!assembly.open}
        inert={!assembly.open || assembly.navigation < 1}>
        {selectedConversation ? (
          <ConversationView
            key={selectedConversation.id}
            working={workingSet.current.get(selectedConversation.id)}
            presentation={pose}
            leaf={assembly.leaf}
            leafContent={assembly.leafContent}
            leafProgress={assembly.leafProgress}
            onLeafChange={assembly.setLeaf}
            conversation={selectedConversation}
            messages={messagesByConv[selectedConversation.id] ?? []}
            anchorRequest={anchorRequest}
            navigationSettled={assembly.navigation === 1}
            onAnchorReady={completeAnchor}
            onSearchReturn={onSearchReturn}
            conversations={sessions}
            people={friends}
            call={call && call.conversationId === selectedConversation.id ? call : null}
            peerTyping={typingConvId === selectedConversation.id}
            onEndCall={() => setCall(null)}
            onSimulateIncoming={(kind, multi) => setCall({ conversationId: selectedConversation.id, kind, direction: 'in', multi })}
            onBack={backToList}
            onSend={sendMessage}
            onTogglePin={togglePin}
            onToggleMute={toggleMute}
            onReact={reactToMessage}
            onEditMessage={editMessage}
            onRecallMessage={recallMessage}
            onPinMessage={pinMessage}
            onMarkMessageForLater={markMessageForLater}
            onRetryMessage={retryMessage}
            onHideMessages={hideMessages}
            onClearHistory={clearMessages}
            onDeleteConversation={deleteConversation}
            onRenameConversation={renameConversation}
            onSetGroupAvatar={setGroupAvatarImage}
            onSetMyNickname={setMyNickname}
            onSetChatBackground={setChatBackground}
            onAddGroupMembers={addGroupMembers}
            onRemoveGroupMember={removeGroupMember}
            onSetGroupMemberRole={setGroupMemberRole}
            onDissolveGroup={dissolveGroup}
            onLeaveGroup={leaveGroup}
            onForwardMessages={forwardMessages}
            onOpenMomentsProfile={onOpenMomentsProfile}
            onOpenMoment={onOpenMoment}
            onStartCall={kind => setCall({ conversationId: selectedConversation.id, kind, direction: 'out' })} />
        ) : (
          <div className="sk-chat-placeholder">
            <Empty icon={<MessagesSquare size={28} strokeWidth={1.5} />}
              description={tab === 'contacts' ? t('conv.selectContact') : t('conv.selectConversation')} />
          </div>
        )}
      </div>
      {!showConversation && (
        <div className="sk-chat-rest-placeholder" aria-hidden="true">
          <Empty icon={<MessagesSquare size={28} strokeWidth={1.5} />}
            description={tab === 'contacts' ? t('conv.selectContact') : t('conv.selectConversation')} />
        </div>
      )}

      <PickPersonDialog open={pickerOpen} people={peoplePool} directory={FEDERATION_DIRECTORY}
        friends={friends} selfName={VIEWER_NAME}
        onDismiss={() => setPickerOpen(false)} onPick={person => { setPickerOpen(false); openPerson(person); }} />
      {/* Candidate pool includes federated contacts: selecting one must hit
          the encrypted-group boundary instead of silently creating a group. */}
      <CreateGroupDialog open={groupOpen} people={PEOPLE} onDismiss={() => setGroupOpen(false)}
        onCreate={createGroup} />
    </div>
  );
}
