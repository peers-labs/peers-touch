import { describe, expect, it } from 'vitest';

import { projectConversations } from './socialProjection';
import type { FriendChatSession, PeerProfile } from './socialTypes';

const SELF = 'ptid:v1:actor:peers:p:printfcoder:1220cb';

function selfSession(overrides: Partial<FriendChatSession> = {}): FriendChatSession {
  return {
    ulid: 'session-self',
    participantAPtid: SELF,
    participantBPtid: SELF,
    lastMessageUlid: '',
    unreadCountA: 0,
    unreadCountB: 0,
    participantADisplayName: '',
    participantAAvatar: '',
    participantBDisplayName: '',
    participantBAvatar: '',
    participantAOnline: false,
    participantBOnline: false,
    ...overrides,
  };
}

const selfProfile = {
  ptid: SELF,
  displayName: 'shuxian',
  username: 'printfcoder',
  avatar: 'https://avatars.example/self.png',
} as unknown as PeerProfile;

describe('projectConversations direct-self', () => {
  it('resolves the self conversation from currentUserProfile instead of a blank row', () => {
    const [conversation] = projectConversations({
      sessions: [selfSession()],
      currentUserPtid: SELF,
      peerOnline: {},
      currentUserProfile: selfProfile,
    });

    expect(conversation.isSelfConversation).toBe(true);
    expect(conversation.peerPtid).toBe(SELF);
    expect(conversation.peerName).toBe('shuxian');
    expect(conversation.peerAvatar).toBe('https://avatars.example/self.png');
  });

  it('resolves a solo self-direct mapped with an empty B participant', () => {
    // sessionFromMessaging used to collapse the sole self member into
    // participantAPtid=self and participantBPtid='', which produced a blank
    // chat title and skipped the self profile branch.
    const [conversation] = projectConversations({
      sessions: [selfSession({ participantBPtid: '' })],
      currentUserPtid: SELF,
      peerOnline: {},
      currentUserProfile: selfProfile,
    });

    expect(conversation.peerPtid).toBe(SELF);
    expect(conversation.isSelfConversation).toBe(true);
    expect(conversation.peerName).toBe('shuxian');
  });

  it('keeps resolving normal peers from peerProfiles', () => {
    const peer = 'ptid:v1:actor:peers:p:otepad:abc';
    const [conversation] = projectConversations({
      sessions: [selfSession({
        ulid: 'session-peer',
        participantBPtid: peer,
        participantBDisplayName: '',
      })],
      currentUserPtid: SELF,
      peerOnline: {},
      peerProfiles: { [peer]: { ptid: peer, displayName: 'otepad', avatar: 'https://x/o.png' } as unknown as PeerProfile },
    });

    expect(conversation.isSelfConversation).toBeFalsy();
    expect(conversation.peerName).toBe('otepad');
    expect(conversation.peerAvatar).toBe('https://x/o.png');
  });
});
