import { type ComponentType, lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { FeedbackHost, useOverlayHost } from '@peers-touch/ui';
import { useAppLifecycle } from './hooks/useAppLifecycle';
import { useAppRuntime } from './hooks/useAppRuntime';
import { useWindowSurface } from './hooks/useWindowSurface';
import { AppFeedbackContext, useAppFeedback } from './hooks/useAppFeedback';
import { OnboardingView } from './views/OnboardingView';
import { ResumingView } from './views/ResumingView';
import { ReadyView } from './views/ReadyView';
import { SurfaceTransitionVeil } from './components/SurfaceTransitionVeil';
import './services/identityHandlers';
import type { AppState, AppLifecycle } from './types/navigation';

const DevOverlayProvider = import.meta.env.DEV
  ? lazy(() => import('./dev/DevOverlayProvider'))
  : null;

interface ViewProps {
  lifecycle: AppLifecycle;
}

const APP_VIEWS: Record<AppState, ComponentType<ViewProps>> = {
  onboarding: OnboardingView,
  resuming: ResumingView,
  ready: ReadyView,
};

function App() {
  const feedback = useAppFeedback();
  const overlayHost = useOverlayHost();
  const lifecycle = useAppLifecycle();
  const criticalRuntimeReady = useAppRuntime(lifecycle);

  const viewState = lifecycle.state === 'ready' && !criticalRuntimeReady
    ? 'resuming'
    : lifecycle.state;
  const View = APP_VIEWS[viewState];

  // Owns the native auth/ready geometry transition and the boot veil that
  // hides the resize; the ready shell mounts only once its frame is settled.
  const surfaceTransition = useWindowSurface(viewState);
  const isReadyTransition = viewState === 'ready';
  const mountReadyShell =
    isReadyTransition && surfaceTransition.readyShellMayMount;

  return (
    <AppFeedbackContext.Provider value={feedback}>
      {isReadyTransition ? (
        // Normally the shell mounts at the confirmed frame behind the veil.
        // The bounded veil failsafe can also release it if native work stalls.
        mountReadyShell ? <ReadyView lifecycle={lifecycle} /> : null
      ) : (
        <View lifecycle={lifecycle} />
      )}
      {/* Fixed-position sibling so the same veil covers both the expand
          (login → ready) and the shrink (logout → auth) transitions. */}
      <SurfaceTransitionVeil
        visible={surfaceTransition.veilVisible}
        leaving={surfaceTransition.veilLeaving}
      />
      {/* Keep session-bound feedback outside the modal's inert background. */}
      {overlayHost.element && createPortal(
        <FeedbackHost channel={feedback} />,
        overlayHost.element,
      )}
      {DevOverlayProvider && <Suspense fallback={null}><DevOverlayProvider /></Suspense>}
    </AppFeedbackContext.Provider>
  );
}

export default App;
