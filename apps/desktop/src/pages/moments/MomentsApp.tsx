import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Dialog, IconButton } from '@peers-touch/ui';
import { ModuleGantry, MOMENTS_GANTRY_HOOKS } from '@peers-touch/ui-composite';
import { useScopedFeedback } from '../../hooks/useAppFeedback';
import { publicFeedErrorKey } from '../../services/publicFeedNative';
import { MomentsFeedView } from './MomentsFeedPage';
import { MomentDetailView } from './MomentDetailPage';
import { MomentsUserView } from './MomentsUserPage';
import { CircleManageView } from './CircleManagePage';
import { MomentComposer } from '../../components/moments/MomentComposer';
import { ensureCircleMemberProfiles, ensureMomentDetailProjection, ensureUserMomentsProjection } from '../../runtimes/momentsRuntime';
import { useActiveDiscoverySlice, useActiveMomentsSlice } from '../../components/moments/useActiveMomentsStore';
import { useMomentsNavigationStore, type MomentsTab } from '../../store/momentsNavigation';
import { useSessionStore } from '../../store/session';
import { WindowDragRegion } from '../../components/shell/WindowDragRegion';
import './moments-layout.css';
import './moments-glass.css';

/** Page owns navigation and transient dialogs; original Runtime owns all reads. */
export function MomentsApp() {
  const scope = useSessionStore(state => `${state.currentUser?.actorPtid ?? ''}:${state.sessionEpoch}:${state.stationPeerId ?? ''}`);
  return <MomentsSessionView key={scope} />;
}

function MomentsSessionView() {
  const { t } = useTranslation('moments');
  const view = useMomentsNavigationStore(state => state.view);
  const setView = useMomentsNavigationStore(state => state.setView);
  const [composerOpen, setComposerOpen] = useState(false);
  const [circleCreateOpen, setCircleCreateOpen] = useState(false);
  const [query, setQuery] = useState('');
  const scrollerRef = useRef<HTMLDivElement>(null);
  const me = useActiveDiscoverySlice(state => state.me);
  const { readError, recoveryError } = useActiveMomentsSlice(state => ({
    readError: state.publicFeedReadError, recoveryError: state.publicFeedRecoveryError,
  }));
  const feedback = useScopedFeedback();
  useEffect(() => {
    const errors = [
      // Public-feed identity/writer notices are account-state guidance, not a
      // blocking function failure: keep them in the single bottom-right stack
      // so read/recovery prompts never split across top and bottom corners.
      { id: 'moments.public-feed.read', error: readError, category: 'process' as const },
      { id: 'moments.public-feed.recovery', error: recoveryError, category: 'process' as const },
    ];
    for (const { id, error, category } of errors) {
      if (error) feedback.warning(t(publicFeedErrorKey(error)), {
        id, category, dedupeKey: error, duration: 0, dismissLabel: t('moments.compose.close'),
      });
      else feedback.resolve(id);
    }
  }, [feedback, readError, recoveryError, t]);
  const activeTab = view.kind === 'tab' ? view.tab : view.from;
  const goTab = useCallback((tab: MomentsTab) => {
    setQuery(''); setView({ kind: 'tab', tab });
    if (tab === 'circles') void ensureCircleMemberProfiles();
  }, [setView]);
  const goDetail = useCallback((postId: string, publicFeedRef?: string) => {
    void ensureMomentDetailProjection(postId, publicFeedRef ? { origin: 'station', publicFeedRef } : undefined);
    setView(previous => ({ kind: 'detail', postId, publicFeedRef, from: previous.kind === 'tab' ? previous.tab : previous.from }));
  }, [setView]);
  const goUser = useCallback((actorPtid: string) => {
    void ensureUserMomentsProjection(actorPtid);
    setView(previous => ({ kind: 'user', actorPtid, from: previous.kind === 'tab' ? previous.tab : previous.from }));
  }, [setView]);
  const goBack = useCallback(() => setView(previous => previous.kind === 'tab' ? previous
    : { kind: 'tab', tab: previous.from }), [setView]);
  const closeCreate = useCallback(() => setCircleCreateOpen(false), []);
  return <div className="moments-app" data-social-glass="" data-social-scope={activeTab}>
    {view.kind === 'tab' && <WindowDragRegion><ModuleGantry
      className={MOMENTS_GANTRY_HOOKS.root}
      tabsClassName={MOMENTS_GANTRY_HOOKS.tabsIsland}
      scopeIsland
      value={activeTab}
      tabs={[{ value: 'feed', label: t('moments.tab.feed') }, { value: 'circles', label: t('moments.tab.circle') }]}
      onChange={goTab}
      tabsAriaLabel={t('moments.scope.label')}
      search={{ query, onQueryChange: setQuery, placeholder: t('moments.scope.search'), label: t('moments.scope.search'), fieldClassName: MOMENTS_GANTRY_HOOKS.searchField }}
      actions={(
        <IconButton
          actionId={activeTab === 'feed' ? 'moments.compose' : 'circle.open-create'}
          iconId="plus"
          iconSize={18}
          emphasis="secondary"
          density="normal"
          className={`${MOMENTS_GANTRY_HOOKS.addButton}${activeTab === 'feed' ? ' pt-mom-compose-open' : ' pt-mom-circle-open'}`}
          label={t(activeTab === 'feed' ? 'moments.action.compose' : 'moments.circle.create')}
          data-acceptance-id={activeTab === 'feed' ? 'social-composer-open' : 'social-circle-create-open'}
          onActivate={() => activeTab === 'feed' ? setComposerOpen(true) : setCircleCreateOpen(true)}
        />
      )}
    /></WindowDragRegion>}
    <div className="moments-scroll" ref={scrollerRef} data-moments-scroller>
      {view.kind === 'detail' ? <MomentDetailView key={view.postId} postId={view.postId} commentId={view.commentId}
        publicFeedRef={view.publicFeedRef} viewerActorPtid={me?.id}
        onBack={goBack} onOpenPost={goDetail} onAuthorClick={goUser} />
        : view.kind === 'user' ? <MomentsUserView actorPtid={view.actorPtid} viewerActorPtid={me?.id}
          onBack={goBack} onOpenPost={goDetail} onAuthorClick={goUser} />
          : view.tab === 'circles' ? <CircleManageView query={query} createOpen={circleCreateOpen} onCloseCreate={closeCreate} />
            : <MomentsFeedView viewerActorPtid={me?.id} onOpenPost={goDetail} onAuthorClick={goUser}
              query={query} scrollRef={scrollerRef} />}
    </div>
    <Dialog open={composerOpen} onDismiss={() => setComposerOpen(false)} title={t('moments.compose.title')}
      closeLabel={t('moments.compose.close')} width={480}>
      {composerOpen && <MomentComposer onDismiss={() => setComposerOpen(false)} onPublished={() => {
        setComposerOpen(false); goTab('feed'); scrollerRef.current?.scrollTo({ top: 0 });
      }} />}
    </Dialog>
  </div>;
}
