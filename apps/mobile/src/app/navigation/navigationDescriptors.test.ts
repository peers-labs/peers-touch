// @ts-nocheck -- Vitest is supplied by the repository test runner, not the Mobile production bundle.

import { beforeEach, describe, expect, it } from 'vitest';

import {
  detailDescriptors,
  overlayDescriptors,
  primaryTabDescriptors,
} from './navigationDescriptors';
import {
  activeMobileDetailRoute,
  navigationLocationKey,
  primaryNavigationLocationKey,
  resetMobileNavigation,
  useMobileNavigationStore,
} from './navigationStore';

describe('Mobile navigation descriptor lifetimes', () => {
  beforeEach(() => {
    resetMobileNavigation();
  });

  it('keeps every primary tab on-visit with no retained page tree', () => {
    expect(primaryTabDescriptors.map(({ routeId }) => routeId)).toEqual([
      'tab:chat', 'tab:moments', 'tab:agent', 'tab:settings',
    ]);
    expect(primaryTabDescriptors.every((descriptor) => (
      descriptor.layout === 'primary' && descriptor.keepAlive === false
    ))).toBe(true);
    expect(detailDescriptors).toHaveLength(14);
    expect(detailDescriptors.every((descriptor) => (
      descriptor.layout === 'detail' && descriptor.keepAlive === false
    ))).toBe(true);
    expect(overlayDescriptors.map(route => route.routeId)).toEqual([
      'overlay:notifications', 'overlay:create-group',
    ]);
    expect(overlayDescriptors.every((descriptor) => (
      descriptor.layout === 'overlay' && descriptor.keepAlive === false
    ))).toBe(true);
  });

  it('binds Group routes to the registered Messaging runtime owner', () => {
    // Conversation/mutation group surfaces are Messaging-owned. The contacts
    // group-chats directory is a Social-owned list entry and is excluded here.
    const groupRoutes = [...detailDescriptors, ...overlayDescriptors].filter(
      (descriptor) => descriptor.routeId.includes('group')
        && descriptor.routeId !== 'detail:group-chats',
    );

    expect(groupRoutes).toHaveLength(2);
    expect(groupRoutes.every(
      (descriptor) => descriptor.ownerRuntimeId === 'messaging',
    )).toBe(true);
    expect(detailDescriptors.find((route) => route.routeId === 'detail:group-chats'))
      .toMatchObject({ ownerRuntimeId: 'social' });
    expect([...detailDescriptors, ...overlayDescriptors].some(
      (descriptor) => descriptor.ownerRuntimeId === 'group',
    )).toBe(false);
  });

  it('returns from the exact message anchor to Search and then its origin', () => {
    const navigation = useMobileNavigationStore.getState();
    navigation.navigatePrimary('tab:settings');
    navigation.pushDetail({ routeId: 'detail:search' });
    navigation.pushDetail({
      routeId: 'detail:chat-conversation', sessionUlid: 'direct',
      messageId: 'reply', threadRootMessageId: 'root',
    });
    expect(navigationLocationKey(activeMobileDetailRoute(useMobileNavigationStore.getState())!))
      .toBe('detail:chat-conversation:direct:reply');
    navigation.popDetail();
    expect(activeMobileDetailRoute(useMobileNavigationStore.getState())?.routeId).toBe('detail:search');
    navigation.popDetail();
    expect(useMobileNavigationStore.getState().primaryRouteId).toBe('tab:settings');
    expect(detailDescriptors.find(route => route.routeId === 'detail:search'))
      .toMatchObject({ ownerRuntimeId: 'search', keepAlive: false });
  });

  it('owns primary and detail route identity independently of business stores', () => {
    useMobileNavigationStore.getState().navigateMessages('contacts');
    useMobileNavigationStore.getState().pushDetail({
      routeId: 'detail:chat-conversation',
      sessionUlid: 'session-1',
    });

    const state = useMobileNavigationStore.getState();
    expect(state.primaryRouteId).toBe('tab:chat');
    expect(state.messagePane).toBe('contacts');
    expect(activeMobileDetailRoute(state)).toEqual({
      routeId: 'detail:chat-conversation',
      sessionUlid: 'session-1',
    });
    expect(navigationLocationKey(activeMobileDetailRoute(state)!)).toBe(
      'detail:chat-conversation:session-1',
    );

    state.popDetail();
    expect(useMobileNavigationStore.getState()).toMatchObject({
      primaryRouteId: 'tab:chat',
      messagePane: 'contacts',
      detailStack: [],
    });
  });

  it('clears detail routes when a primary tab replaces the location', () => {
    useMobileNavigationStore.getState().pushDetail({
      routeId: 'detail:group-conversation',
      groupUlid: 'group-1',
    });
    useMobileNavigationStore.getState().openOverlay({
      routeId: 'overlay:notifications',
    });

    useMobileNavigationStore.getState().navigatePrimary('tab:moments');

    const state = useMobileNavigationStore.getState();
    expect(state.primaryRouteId).toBe('tab:moments');
    expect(state.detailStack).toEqual([]);
    expect(state.overlayRoute).toBeNull();
  });

  it('owns contact, moment, and setting details by stable route identity', () => {
    const navigation = useMobileNavigationStore.getState();
    navigation.pushDetail({
      routeId: 'detail:contact-profile',
      actorPtid: 'ptid:contact-1',
    });
    navigation.pushDetail({
      routeId: 'detail:moment',
      postId: 'post-1',
    });
    navigation.pushDetail({
      routeId: 'detail:setting',
      settingId: 'privacy-security',
    });
    navigation.pushDetail({
      routeId: 'detail:moment',
      postId: 'post-1',
    });

    const state = useMobileNavigationStore.getState();
    expect(state.detailStack.map(navigationLocationKey)).toEqual([
      'detail:contact-profile:ptid:contact-1',
      'detail:setting:privacy-security',
      'detail:moment:post-1',
    ]);

    state.popDetail();
    expect(activeMobileDetailRoute(useMobileNavigationStore.getState())).toEqual({
      routeId: 'detail:setting',
      settingId: 'privacy-security',
    });
  });

  it('owns Social search and canonical profile route state', () => {
    const navigation = useMobileNavigationStore.getState();
    navigation.pushDetail({ routeId: 'detail:social-search' });
    navigation.pushDetail({
      routeId: 'detail:social-profile',
      actorPtid: 'ptid:bob',
      federationId: 'federation-1',
    });

    expect(navigationLocationKey(activeMobileDetailRoute(
      useMobileNavigationStore.getState(),
    )!)).toBe(
      'detail:social-profile:ptid:bob:federation-1',
    );

    navigation.popDetail();
    expect(activeMobileDetailRoute(useMobileNavigationStore.getState())).toEqual({
      routeId: 'detail:social-search',
    });
  });

  it('owns Circle list, editor, and member picker route identity', () => {
    const navigation = useMobileNavigationStore.getState();
    navigation.pushDetail({ routeId: 'detail:social-circles' });
    navigation.pushDetail({
      routeId: 'detail:social-circle',
      circleId: '42',
    });
    navigation.pushDetail({
      routeId: 'detail:social-circle-members',
      circleId: '42',
    });

    expect(useMobileNavigationStore.getState().detailStack.map(navigationLocationKey)).toEqual([
      'detail:social-circles',
      'detail:social-circle:42',
      'detail:social-circle-members:42',
    ]);
  });

  it('owns one selected-only overlay and clears it before detail navigation', () => {
    const navigation = useMobileNavigationStore.getState();
    navigation.openOverlay({ routeId: 'overlay:notifications' });
    expect(useMobileNavigationStore.getState().overlayRoute).toEqual({
      routeId: 'overlay:notifications',
    });

    useMobileNavigationStore.getState().openOverlay({
      routeId: 'overlay:create-group',
    });
    expect(useMobileNavigationStore.getState().overlayRoute).toEqual({
      routeId: 'overlay:create-group',
    });

    useMobileNavigationStore.getState().pushDetail({
      routeId: 'detail:contact-profile',
      actorPtid: 'ptid:contact-2',
    });
    expect(useMobileNavigationStore.getState().overlayRoute).toBeNull();

    useMobileNavigationStore.getState().openOverlay({
      routeId: 'overlay:notifications',
    });
    useMobileNavigationStore.getState().closeOverlay();
    expect(useMobileNavigationStore.getState().overlayRoute).toBeNull();
    expect(activeMobileDetailRoute(useMobileNavigationStore.getState())).toEqual({
      routeId: 'detail:contact-profile',
      actorPtid: 'ptid:contact-2',
    });
  });

  it('pushes Find People as a detail and returns to its original messages pane', () => {
    const navigation = useMobileNavigationStore.getState();
    navigation.navigateMessages('chats');
    navigation.pushDetail({ routeId: 'detail:find-people' });
    expect(activeMobileDetailRoute(useMobileNavigationStore.getState()))
      .toEqual({ routeId: 'detail:find-people' });
    expect(useMobileNavigationStore.getState().overlayRoute).toBeNull();
    expect(navigationLocationKey({ routeId: 'detail:find-people' })).toBe('detail:find-people');
    navigation.popDetail();
    expect(useMobileNavigationStore.getState()).toMatchObject({ messagePane: 'chats', detailStack: [] });
  });

  it('resets primary, detail, and overlay navigation atomically', () => {
    const navigation = useMobileNavigationStore.getState();
    navigation.navigatePrimary('tab:settings');
    navigation.pushDetail({
      routeId: 'detail:setting',
      settingId: 'notifications',
    });
    useMobileNavigationStore.getState().openOverlay({
      routeId: 'overlay:notifications',
    });

    useMobileNavigationStore.getState().reset();

    expect(useMobileNavigationStore.getState()).toMatchObject({
      primaryRouteId: 'tab:chat',
      messagePane: 'chats',
      messageSearchOpen: false,
      messageQueries: { chats: '', contacts: '' },
      detailStack: [],
      overlayRoute: null,
    });
  });

  it('retains the selected pane and independent search contexts through detail and tab return', () => {
    const navigation = useMobileNavigationStore.getState();
    navigation.setMessageQuery('chats', 'group');
    navigation.navigateMessages('contacts');
    navigation.setMessageQuery('contacts', 'Alice');
    navigation.setMessageSearchOpen(true);
    navigation.pushDetail({ routeId: 'detail:contact-profile', actorPtid: 'Alice' });
    navigation.pushDetail({ routeId: 'detail:chat-conversation', sessionUlid: 'direct' });
    navigation.popDetail();
    navigation.popDetail();
    expect(primaryNavigationLocationKey(useMobileNavigationStore.getState())).toBe('tab:chat:contacts');
    expect(useMobileNavigationStore.getState()).toMatchObject({
      messagePane: 'contacts', messageSearchOpen: true,
      messageQueries: { chats: 'group', contacts: 'Alice' },
    });
    navigation.navigatePrimary('tab:moments');
    navigation.navigatePrimary('tab:chat');
    expect(primaryNavigationLocationKey(useMobileNavigationStore.getState())).toBe('tab:chat:contacts');
    navigation.navigateMessages('chats');
    expect(primaryNavigationLocationKey(useMobileNavigationStore.getState())).toBe('tab:chat:chats');
    expect(useMobileNavigationStore.getState().messageQueries).toEqual({ chats: 'group', contacts: 'Alice' });
  });
});
