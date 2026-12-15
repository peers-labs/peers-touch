// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { createFeedbackChannel, FeedbackHost, UIProvider } from '@peers-touch/ui';
import { AppFeedbackContext } from '../../hooks/useAppFeedback';

const fixture = vi.hoisted(() => ({
  session: { authenticated: true, currentUser: { actorPtid: 'alice' }, stationPeerId: 'station', sessionEpoch: 1 },
  errors: { publicFeedReadError: 'FEED_PROJECTION_UNVERIFIED' as string | null,
    publicFeedRecoveryError: 'FEED_PENDING_ACK' as string | null },
  view: { kind: 'tab' as const, tab: 'feed' },
  t: (key: string) => key,
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: fixture.t }) }));
vi.mock('../../store/session', () => ({
  useSessionStore: Object.assign((select: (state: unknown) => unknown) => select(fixture.session), {
    getState: () => fixture.session, subscribe: () => () => {},
  }),
}));
vi.mock('../../store/momentsNavigation', () => ({
  useMomentsNavigationStore: (select: (state: unknown) => unknown) => select({
    view: fixture.view, setView: () => {},
  }),
}));
vi.mock('../../components/moments/useActiveMomentsStore', () => ({
  useActiveDiscoverySlice: (select: (state: unknown) => unknown) => select({ me: { id: 'alice' } }),
  useActiveMomentsSlice: (select: (state: unknown) => unknown) => select(fixture.errors),
}));
vi.mock('../../runtimes/momentsRuntime', () => ({
  ensureCircleMemberProfiles: () => {}, ensureMomentDetailProjection: () => {}, ensureUserMomentsProjection: () => {},
}));
vi.mock('./MomentsFeedPage', () => ({ MomentsFeedView: () => <div data-feed /> }));
vi.mock('./MomentDetailPage', () => ({ MomentDetailView: () => <div /> }));
vi.mock('./MomentsUserPage', () => ({ MomentsUserView: () => <div /> }));
vi.mock('./CircleManagePage', () => ({ CircleManageView: () => <div data-circles /> }));
vi.mock('../../components/moments/MomentComposer', () => ({ MomentComposer: () => <div /> }));
vi.mock('../../components/shell/WindowDragRegion', () => ({
  WindowDragRegion: ({ children }: { children: unknown }) => children,
}));
import { MomentsApp } from './MomentsApp';

let dispose = async () => {};
afterEach(async () => { await dispose(); vi.unstubAllGlobals(); });
it('routes read and recovery failures outside the feed and preserves errors after dismissal', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  dispose = async () => { await act(async () => root.unmount()); container.remove(); };
  const channel = createFeedbackChannel();
  const render = async () => {
    await act(async () => root.render(<UIProvider theme="light"><AppFeedbackContext.Provider value={channel}>
      <FeedbackHost channel={channel} /><MomentsApp />
    </AppFeedbackContext.Provider></UIProvider>));
  };
  await render();
  expect(container.querySelector('.moments-scroll [role="alert"]')).toBeNull();
  // Both public-feed identity notices share the single bottom-right stack.
  expect(container.querySelector('[data-category="process"]')?.textContent).toContain('verificationFailed');
  expect(container.querySelector('[data-category="process"]')?.textContent).toContain('pending');
  for (const close of container.querySelectorAll('.pt-toast button')) {
    await act(async () => (close as HTMLButtonElement).click());
  }
  expect(fixture.errors.publicFeedReadError).toBe('FEED_PROJECTION_UNVERIFIED');
  expect(fixture.errors.publicFeedRecoveryError).toBe('FEED_PENDING_ACK');
  fixture.view.tab = 'circles';
  await render();
  expect(container.querySelectorAll('.pt-toast')).toHaveLength(0);
  fixture.errors.publicFeedReadError = null;
  fixture.errors.publicFeedRecoveryError = null;
  await render();
  fixture.errors.publicFeedReadError = 'FEED_PROJECTION_UNVERIFIED';
  await render();
  expect(container.querySelectorAll('.pt-toast')).toHaveLength(1);
  expect(container.querySelector('[data-category="process"]')?.textContent).toContain('verificationFailed');
});
