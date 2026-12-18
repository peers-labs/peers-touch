import { create } from '@bufbuild/protobuf';
import { describe, expect, it } from 'vitest';

import {
  FollowerSchema,
  FollowingSchema,
} from '../gen/proto/domain/social/relationship_pb';
import type { AccountProfile } from '../services/desktop_api';
import type { DesktopIMConversationProjection } from './socialProjection';
import type { FriendRequestData } from './socialNormalizers';
import {
  chatActorIdentityMetadata,
  chatActorIdentityMetadataParts,
  isSameStationActor,
  localFederationFallback,
  pendingIncomingCount,
  projectChatFriendContacts,
  projectChatFriendRequestPeers,
  projectMutualFriends,
  singleFederationId,
} from './friendshipProjection';

function conversation(
  id: string,
  peerPtid: string,
  federationId: string,
): DesktopIMConversationProjection {
  return {
    id,
    kind: 'friend',
    peerPtid,
    federationId,
    title: 'Conversation title',
    avatar: 'conversation-avatar',
    lastActivityMs: 0,
    unread: 0,
    visibleUnread: 0,
    muted: false,
    alertEnabled: true,
    hidden: false,
    syncStatus: 'live',
  };
}

function acceptedRequest(
  senderPtid: string,
  receiverPtid: string,
  federationId: string,
): FriendRequestData {
  return {
    id: `${senderPtid}:${receiverPtid}`,
    senderPtid,
    receiverPtid,
    federationId,
    senderHomeStationPeerId: '',
    receiverHomeStationPeerId: '',
    status: 2,
    message: '',
    createdAt: '',
    respondedAt: '',
    senderDisplayName: '',
    senderAvatar: '',
    receiverDisplayName: '',
    receiverAvatar: '',
  };
}

function friendRequest(overrides: Partial<FriendRequestData> & Pick<FriendRequestData, 'id' | 'senderPtid' | 'receiverPtid' | 'status'>): FriendRequestData {
  return {
    federationId: 'federation-current',
    senderHomeStationPeerId: '',
    receiverHomeStationPeerId: '',
    message: '',
    createdAt: '',
    respondedAt: '',
    senderDisplayName: '',
    senderAvatar: '',
    receiverDisplayName: '',
    receiverAvatar: '',
    ...overrides,
  };
}

describe('projectMutualFriends', () => {
  it('uses only the intersection of followers and following', () => {
    const followers = [
      create(FollowerSchema, {
        actorPtid: 'ptid:alice',
        username: 'alice',
        displayName: 'Alice',
        avatarUrl: 'alice-avatar',
      }),
      create(FollowerSchema, {
        actorPtid: 'ptid:follower-only',
        username: 'follower-only',
      }),
    ];
    const following = [
      create(FollowingSchema, {
        actorPtid: 'ptid:alice',
        username: 'alice',
        displayName: 'Alice',
      }),
      create(FollowingSchema, {
        actorPtid: 'ptid:following-only',
        username: 'following-only',
      }),
    ];

    expect(projectMutualFriends(followers, following)).toEqual([
      expect.objectContaining({
        actorPtid: 'ptid:alice',
        displayName: 'Alice',
        avatarUrl: 'alice-avatar',
        homeStationPeerId: '',
      }),
    ]);
  });

  it('keeps same-name actors separate by PTID and projects their Home Stations', () => {
    const followers = [
      create(FollowerSchema, {
        actorPtid: 'ptid:bob:station-a',
        username: 'bob',
        displayName: 'Bob',
        federatedHandle: '@bob@station-a.example',
        homeStationDomain: 'station-a.example',
        homeStationPeerId: 'station-a-peer',
      }),
      create(FollowerSchema, {
        actorPtid: 'ptid:bob:station-b',
        username: 'bob',
        displayName: 'Bob',
        federatedHandle: '@bob@station-b.example',
        homeStationDomain: 'station-b.example',
        homeStationPeerId: 'station-b-peer',
      }),
    ];
    const following = [
      create(FollowingSchema, {
        actorPtid: 'ptid:bob:station-a',
        username: 'bob',
        displayName: 'Bob',
        federatedHandle: '@bob@station-a.example',
        homeStationDomain: 'station-a.example',
        homeStationPeerId: 'station-a-peer',
      }),
      create(FollowingSchema, {
        actorPtid: 'ptid:bob:station-b',
        username: 'bob',
        displayName: 'Bob',
        federatedHandle: '@bob@station-b.example',
        homeStationDomain: 'station-b.example',
        homeStationPeerId: 'station-b-peer',
      }),
    ];

    expect(projectMutualFriends(followers, following)).toEqual([
      expect.objectContaining({
        actorPtid: 'ptid:bob:station-a',
        federatedHandle: '@bob@station-a.example',
        homeStationPeerId: 'station-a-peer',
      }),
      expect.objectContaining({
        actorPtid: 'ptid:bob:station-b',
        federatedHandle: '@bob@station-b.example',
        homeStationPeerId: 'station-b-peer',
      }),
    ]);
  });
});

describe('projectChatFriendContacts', () => {
  it('uses accepted friend-request authority and ignores conversation-only peers', () => {
    const contacts = projectChatFriendContacts({
      conversations: [
        conversation('direct-alice', 'ptid:alice', 'federation-from-conversation'),
        conversation('direct-not-friend', 'ptid:not-friend', 'federation-ignored'),
      ],
      friendRequests: [
        {
          ...acceptedRequest('ptid:self', 'ptid:alice', 'federation-request'),
          receiverDisplayName: 'Alice',
          receiverAvatar: 'alice-avatar',
          receiverHomeStationPeerId: 'station-peer',
        },
      ],
      peerProfiles: {},
      currentUserPtid: 'ptid:self',
      federations: [{
        federationId: 'federation-default',
        name: 'Default Federation',
      }],
      stationNamesByPeerId: {
        'station-peer': 'Aspen Station',
      },
    });

    expect(contacts).toEqual([
      expect.objectContaining({
        actorPtid: 'ptid:alice',
        conversationId: 'direct-alice',
        federationId: 'federation-from-conversation',
        homeStationPeerId: 'station-peer',
        homeStationName: 'Aspen Station',
      }),
    ]);
  });

  it('assigns the sole available federation before a Direct conversation exists', () => {
    const contacts = projectChatFriendContacts({
      conversations: [],
      friendRequests: [{
        ...acceptedRequest('ptid:self', 'ptid:carol', ''),
        receiverDisplayName: 'Carol',
      }],
      peerProfiles: {},
      currentUserPtid: 'ptid:self',
      federations: [{
        federationId: 'federation-current',
        name: 'Current Federation',
      }],
    });

    expect(contacts[0]).toMatchObject({
      actorPtid: 'ptid:carol',
      federationId: 'federation-current',
      federationName: 'Current Federation',
    });
    expect(contacts[0]?.conversationId).toBeUndefined();
  });

  it('uses one authoritative profile priority on every contact surface', () => {
    const contacts = projectChatFriendContacts({
      conversations: [
        conversation('direct-bob', 'ptid:bob', 'federation-current'),
      ],
      friendRequests: [
        {
          ...acceptedRequest('ptid:self', 'ptid:bob', 'federation-current'),
          receiverDisplayName: 'Bob request',
          receiverAvatar: 'request-avatar',
          receiverHomeStationPeerId: 'station-peer',
        },
      ],
      peerProfiles: {
        'ptid:bob': {
          id: 'ptid:bob',
          username: 'bob',
          acct: '@bob@station.example',
          display_name: 'Bob Home',
          avatar: 'home-avatar',
        } as AccountProfile,
      },
      currentUserPtid: 'ptid:self',
      federations: [{
        federationId: 'federation-current',
        name: 'Friends Federation',
      }],
      stationNamesByPeerId: {
        'station-peer': 'Aspen Station',
      },
      stationNamesByActorPtid: {
        'ptid:bob': 'Bob Home Station',
      },
    });

    expect(contacts[0]).toMatchObject({
      actorPtid: 'ptid:bob',
      displayName: 'Bob Home',
      avatarUrl: 'home-avatar',
      federatedHandle: '@bob@station.example',
      homeStationDomain: 'station.example',
      homeStationPeerId: 'station-peer',
      homeStationName: 'Bob Home Station',
      federationId: 'federation-current',
      federationName: 'Friends Federation',
    });
    expect(chatActorIdentityMetadata(contacts[0]!))
      .toBe('Friends Federation · Bob Home Station');
    expect(chatActorIdentityMetadataParts(contacts[0]!)).toEqual({
      federation: 'Friends Federation',
      station: 'Bob Home Station',
    });
  });

  it('keys contact avatars on canonical identity, never the rotating projection token', () => {
    const base = {
      id: 'ptid:bob',
      username: 'bob',
      acct: '@bob@station.example',
      display_name: 'Bob Home',
    };
    const project = (avatar: string, avatarIdentity?: string) => projectChatFriendContacts({
      conversations: [conversation('direct-bob', 'ptid:bob', 'federation-current')],
      friendRequests: [{
        ...acceptedRequest('ptid:self', 'ptid:bob', 'federation-current'),
        receiverDisplayName: 'Bob request',
      }],
      peerProfiles: {
        'ptid:bob': {
          ...base,
          avatar,
          ...(avatarIdentity ? { avatar_identity: avatarIdentity } : {}),
        } as AccountProfile,
      },
      currentUserPtid: 'ptid:self',
      federations: [{ federationId: 'federation-current', name: 'Friends Federation' }],
    })[0];

    // The peer profile edge carries a rotating projected token plus the
    // stable canonical identity; contacts must key on the identity.
    expect(project(
      'station-resource://local/01FIRSTTOKEN',
      '/sub-oss/file?key=avatars%2Fbob.png',
    )?.avatarUrl).toBe('/sub-oss/file?key=avatars%2Fbob.png');
    expect(project(
      'station-resource://local/01ROTATEDTOKEN',
      '/sub-oss/file?key=avatars%2Fbob.png',
    )?.avatarUrl).toBe('/sub-oss/file?key=avatars%2Fbob.png');

    // Older runtimes without avatar_identity keep the legacy profile fallback.
    expect(project('legacy-avatar')?.avatarUrl).toBe('legacy-avatar');
    // Without any profile, the friend-request payload avatar is used.
    expect(projectChatFriendContacts({
      conversations: [conversation('direct-bob', 'ptid:bob', 'federation-current')],
      friendRequests: [{
        ...acceptedRequest('ptid:self', 'ptid:bob', 'federation-current'),
        receiverDisplayName: 'Bob request',
        receiverAvatar: 'request-avatar',
      }],
      peerProfiles: {},
      currentUserPtid: 'ptid:self',
      federations: [{ federationId: 'federation-current', name: 'Friends Federation' }],
    })[0]?.avatarUrl).toBe('request-avatar');
  });

  it('does not fabricate contacts from pending, rejected, or conversation state', () => {
    const pending = {
      ...acceptedRequest('ptid:self', 'ptid:pending', 'federation-current'),
      status: 1,
    };
    const rejected = {
      ...acceptedRequest('ptid:self', 'ptid:rejected', 'federation-current'),
      status: 3,
    };

    expect(projectChatFriendContacts({
      conversations: [
        conversation('direct-stranger', 'ptid:stranger', 'federation-current'),
      ],
      friendRequests: [pending, rejected],
      peerProfiles: {},
      currentUserPtid: 'ptid:self',
      federations: [{
        federationId: 'federation-current',
        name: 'Current Federation',
      }],
    })).toEqual([]);
  });

  it('keeps only the federation label when the Station has no human name', () => {
    expect(chatActorIdentityMetadataParts({
      federatedHandle: '@bob@remote.station.example',
      homeStationDomain: '',
      homeStationPeerId: '12D3KooW-remote',
      federationId: 'federation-current',
      federationName: 'Friends Federation',
    })).toEqual({
      federation: 'Friends Federation',
      // A raw host domain is routing data, never a user-visible station label.
      station: '',
    });
  });

  it('exposes a human Station name but rejects raw authorities', () => {
    expect(chatActorIdentityMetadataParts({
      federatedHandle: '@bob@remote.station.example',
      homeStationDomain: 'remote.station.example',
      homeStationName: 'Aspen Station',
      homeStationPeerId: '12D3KooW-remote',
      federationId: 'federation-current',
      federationName: 'Friends Federation',
    })).toEqual({
      federation: 'Friends Federation',
      station: 'Aspen Station',
    });

    expect(chatActorIdentityMetadataParts({
      federatedHandle: '@bob@10.0.0.5:18280',
      homeStationDomain: '10.0.0.5:18280',
      homeStationName: '10.0.0.5:18280',
      homeStationPeerId: '12D3KooW-remote',
      federationId: 'federation-current',
      federationName: '',
    })).toEqual({ federation: 'federation-current', station: '' });
  });
});

describe('projectChatFriendRequestPeers', () => {
  it('consolidates request attempts by canonical counterparty PTID', () => {
    const rejected = {
      ...acceptedRequest('ptid:self', 'ptid:alice', 'federation-current'),
      id: 'request-rejected',
      status: 3,
      createdAt: '2026-09-17T09:00:00.000Z',
      respondedAt: '2026-09-17T09:01:00.000Z',
    };
    const accepted = {
      ...acceptedRequest('ptid:self', 'ptid:alice', 'federation-current'),
      id: 'request-accepted',
      createdAt: '2026-09-17T10:00:00.000Z',
      respondedAt: '2026-09-17T10:01:00.000Z',
    };

    expect(projectChatFriendRequestPeers(
      [accepted, rejected],
      'ptid:self',
    )).toEqual([{
      peerPtid: 'ptid:alice',
      request: accepted,
      direction: 'outgoing',
      attemptCount: 2,
    }]);
  });

  it('never merges same-name actors with distinct PTIDs', () => {
    expect(projectChatFriendRequestPeers([
      {
        ...acceptedRequest('ptid:self', 'ptid:alice:station-a', 'federation-current'),
        receiverDisplayName: 'Alice',
      },
      {
        ...acceptedRequest('ptid:self', 'ptid:alice:station-b', 'federation-current'),
        receiverDisplayName: 'Alice',
      },
    ], 'ptid:self')).toHaveLength(2);
  });
});

describe('pendingIncomingCount', () => {
  const self = 'ptid:self';

  it('counts each distinct incoming peer with a pending request once', () => {
    const requests = [
      friendRequest({ id: 'r-alice-1', senderPtid: 'ptid:alice', receiverPtid: self, status: 1, createdAt: '2026-09-17T09:00:00.000Z' }),
      friendRequest({ id: 'r-alice-2', senderPtid: 'ptid:alice', receiverPtid: self, status: 1, createdAt: '2026-09-17T09:05:00.000Z' }),
      friendRequest({ id: 'r-bob', senderPtid: 'ptid:bob', receiverPtid: self, status: 1 }),
    ];

    expect(pendingIncomingCount(requests, self)).toBe(2);
  });

  it('excludes outgoing pending requests the viewer sent', () => {
    const requests = [
      friendRequest({ id: 'r-out', senderPtid: self, receiverPtid: 'ptid:carol', status: 1 }),
      friendRequest({ id: 'r-in', senderPtid: 'ptid:dan', receiverPtid: self, status: 1 }),
    ];

    expect(pendingIncomingCount(requests, self)).toBe(1);
  });

  it('excludes processed accepted, rejected and expired requests', () => {
    const requests = [
      friendRequest({ id: 'r-accepted', senderPtid: 'ptid:alice', receiverPtid: self, status: 2 }),
      friendRequest({ id: 'r-rejected', senderPtid: 'ptid:bob', receiverPtid: self, status: 3 }),
      friendRequest({ id: 'r-expired', senderPtid: 'ptid:carol', receiverPtid: self, status: 4 }),
    ];

    expect(pendingIncomingCount(requests, self)).toBe(0);
  });

  it('does not count settled rows for peers locally dismissed from history', () => {
    // Dismissal is a History-section archive action: the dismissed store only
    // ever contains counterparty peers whose latest rows are settled.
    const dismissedPeer = 'ptid:dismissed';
    const requests = [
      friendRequest({ id: 'r-dismissed-accepted', senderPtid: dismissedPeer, receiverPtid: self, status: 2, respondedAt: '2026-09-17T10:00:00.000Z' }),
      friendRequest({ id: 'r-dismissed-rejected', senderPtid: dismissedPeer, receiverPtid: self, status: 3, respondedAt: '2026-09-17T09:00:00.000Z' }),
      friendRequest({ id: 'r-active', senderPtid: 'ptid:erin', receiverPtid: self, status: 1 }),
    ];

    expect(pendingIncomingCount(requests, self)).toBe(1);
  });

  it('counts a fresh pending request from a previously dismissed peer (re-surface)', () => {
    // The dismissed set hides settled history only. A brand-new pending
    // incoming request must re-surface in the queue and raise the badge.
    const reRequestingPeer = 'ptid:again';
    const requests = [
      friendRequest({ id: 'r-old-accepted', senderPtid: reRequestingPeer, receiverPtid: self, status: 2, respondedAt: '2026-09-17T08:00:00.000Z' }),
      friendRequest({ id: 'r-new-pending', senderPtid: reRequestingPeer, receiverPtid: self, status: 1, createdAt: '2026-09-18T08:00:00.000Z' }),
    ];

    expect(pendingIncomingCount(requests, self)).toBe(1);
  });

  it('returns 0 for an empty viewer identity or an empty request list', () => {
    const requests = [
      friendRequest({ id: 'r-in', senderPtid: 'ptid:alice', receiverPtid: self, status: 1 }),
    ];

    expect(pendingIncomingCount(requests, '')).toBe(0);
    expect(pendingIncomingCount(requests, '   ')).toBe(0);
    expect(pendingIncomingCount([], self)).toBe(0);
  });
});

describe('singleFederationId', () => {
  it('returns the only explicit federation scope', () => {
    expect(singleFederationId([
      { federationId: 'federation-current' },
    ])).toBe('federation-current');
  });

  it('does not guess when multiple federation scopes are available', () => {
    expect(singleFederationId([
      { federationId: 'federation-a' },
      { federationId: 'federation-b' },
    ])).toBe('');
  });
});

describe('localFederationFallback', () => {
  it('returns the first non-empty local federation context', () => {
    expect(localFederationFallback([
      { federationId: '  ' },
      { federationId: 'federation-local' },
      { federationId: 'federation-other' },
    ])).toBe('federation-local');
  });

  it('stays empty when no federation context exists so callers keep their guard', () => {
    expect(localFederationFallback([])).toBe('');
    expect(localFederationFallback([{ federationId: '   ' }])).toBe('');
  });
});

describe('isSameStationActor', () => {
  it('is true only when both Home Station peer ids match', () => {
    expect(isSameStationActor({
      selfHomeStationPeerId: 'station-local',
      targetHomeStationPeerId: 'station-local',
    })).toBe(true);
  });

  it('is false for a federated actor or missing self identity', () => {
    expect(isSameStationActor({
      selfHomeStationPeerId: 'station-local',
      targetHomeStationPeerId: 'station-remote',
    })).toBe(false);
    expect(isSameStationActor({
      selfHomeStationPeerId: undefined,
      targetHomeStationPeerId: 'station-local',
    })).toBe(false);
    expect(isSameStationActor({
      selfHomeStationPeerId: 'station-local',
      targetHomeStationPeerId: '  ',
    })).toBe(false);
  });
});
