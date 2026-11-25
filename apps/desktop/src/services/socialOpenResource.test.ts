import { create } from '@bufbuild/protobuf';
import { beforeEach, expect, it, vi } from 'vitest';
import { ResourceRefSchema } from '../gen/proto/domain/search/search_pb';
import type { Navigation } from '../types/navigation';
import { openDeviceSocialResource } from './socialOpenResource';

const fixture = vi.hoisted(() => ({
  ensure: vi.fn(),
  setView: vi.fn(),
  thread: { comments: [{ commentId: 'old-comment' }] },
}));

vi.mock('../runtimes/momentsRuntime', () => ({
  ensureMomentDetailProjection: fixture.ensure,
  isPrivateMomentPost: () => true,
}));
vi.mock('../store/moments', () => ({
  useMomentsStore: { getState: () => ({ postsById: { post: { id: 'post' } } }) },
}));
vi.mock('../store/momentsNavigation', () => ({
  useMomentsNavigationStore: { getState: () => ({ setView: fixture.setView }) },
}));
vi.mock('../store/privateComments', () => ({
  usePrivateCommentsStore: { getState: () => ({}) },
  selectPrivateCommentThread: () => fixture.thread,
}));

const resource = create(ResourceRefSchema, {
  kind: 'social-comment', id: 'old-comment', authorityNamespace: 'social',
  parent: { kind: 'social-post', id: 'post', authorityNamespace: 'social' },
  anchor: { kind: 'comment', id: 'old-comment' },
});

beforeEach(() => {
  fixture.ensure.mockReset();
  fixture.setView.mockClear();
});

it('keeps the Search surface until the original historical comment is acquired', async () => {
  let complete: () => void = () => {};
  fixture.ensure.mockReturnValue(new Promise<void>(resolve => { complete = resolve; }));
  const navigation = { navigateTo: vi.fn() } as unknown as Navigation;
  const opening = openDeviceSocialResource(resource, navigation, () => true);
  expect(fixture.setView).not.toHaveBeenCalled();
  expect(navigation.navigateTo).not.toHaveBeenCalled();
  expect(fixture.ensure).toHaveBeenCalledWith('post', { origin: 'device', commentId: 'old-comment' });

  complete();
  await opening;
  expect(fixture.setView.mock.calls[0][0]({ kind: 'tab', tab: 'feed' })).toEqual({
    kind: 'detail', postId: 'post', commentId: 'old-comment', from: 'feed',
  });
  expect(navigation.navigateTo).toHaveBeenCalledExactlyOnceWith('moments');
});

it('does not navigate if the open intent expires during the original read', async () => {
  fixture.ensure.mockResolvedValue(undefined);
  const navigation = { navigateTo: vi.fn() } as unknown as Navigation;
  const current = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
  await expect(openDeviceSocialResource(resource, navigation, current))
    .rejects.toThrow('search.error.resourceUnavailable');
  expect(navigation.navigateTo).not.toHaveBeenCalled();
  expect(fixture.setView).not.toHaveBeenCalled();
});
