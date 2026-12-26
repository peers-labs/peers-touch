import { useSocialStore } from '../social/socialStore';
import { wakeActiveMessagingSession } from '../../runtimes/messagingRuntime';
import { secureRandomUuid } from '../../utils/randomIdentity';

const FRIEND_REQUEST_STATUS_ACCEPTED = 2;

// ---------------------------------------------------------------------------
// Command dispatchers
// ---------------------------------------------------------------------------

export async function dispatchSendFriendRequest(
  receiverPtid: string,
  receiverHomeStationPeerId: string,
  federationId: string,
  message: string,
) {
  return useSocialStore.getState().sendFriendRequest(
    receiverPtid,
    receiverHomeStationPeerId,
    federationId,
    message,
  );
}

export async function dispatchOpenContactChat(
  peerPtid: string,
  federationId?: string,
): Promise<string> {
  // federationId is deprecated for Direct: the Station derives the scope from
  // the two actors' Home Stations. The parameter is accepted for call-site
  // compatibility but never used.
  void federationId;
  const conversationId = await useSocialStore.getState()
    .openDirectConversation(peerPtid);
  await wakeActiveMessagingSession();
  if (!useSocialStore.getState().sessions.some(
    (session) => session.ulid === conversationId,
  )) {
    throw new Error('mobile.contacts.conversationPreparing');
  }
  return conversationId;
}

export async function dispatchAcceptFriendRequest(requestId: string): Promise<void> {
  await useSocialStore.getState().acceptFriendRequest(requestId);
  // The accepted relationship is already projected. Messaging owns reporting
  // and retrying a failed wake; that failure cannot undo the decision.
  void wakeActiveMessagingSession().catch(() => undefined);
}

export async function dispatchRejectFriendRequest(requestId: string): Promise<void> {
  await useSocialStore.getState().rejectFriendRequest(requestId);
}

export async function dispatchCreateGroup(input: {
  name: string;
  description: string;
  initialMemberPtids: string[];
}) {
  const social = useSocialStore.getState();
  const federationIds = new Set(input.initialMemberPtids.map((memberPtid) => {
    const relationship = social.friendRequests.find((request) =>
      request.status === FRIEND_REQUEST_STATUS_ACCEPTED
      && request.federationId.trim()
      && (
        (request.senderPtid === social.currentUserPtid && request.receiverPtid === memberPtid)
        || (request.receiverPtid === social.currentUserPtid && request.senderPtid === memberPtid)
      )
    );
    if (!relationship) throw new Error('mobile.group.federationScopeRequired');
    return relationship.federationId;
  }));
  if (federationIds.size !== 1) {
    throw new Error('mobile.group.federationScopeRequired');
  }
  const result = await social.createGroup({
    conversationId: secureRandomUuid(
      'mobile.group.conversationIdentityUnavailable',
    ),
    name: input.name,
    description: input.description,
    memberPtids: input.initialMemberPtids,
    federationId: [...federationIds][0],
  });
  await wakeActiveMessagingSession();
  const description = input.description.trim();
  const current = useSocialStore.getState();
  const projection = current.messagingConversations.find(
    (conversation) => conversation.conversationId === result.conversationId,
  );
  if (description && projection && projection.description !== description) {
    await current.updateGroupConversation(result.conversationId, {
      description,
    });
    await wakeActiveMessagingSession();
  }
  return result;
}
