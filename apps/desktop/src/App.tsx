import { lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { FeedbackHost, useOverlayHost } from '@peers-touch/ui';
import { useAppLifecycle } from './hooks/useAppLifecycle';
import { useAppRuntime } from './hooks/useAppRuntime';
import { useWindowSurface } from './hooks/useWindowSurface';
import { AppFeedbackContext, useAppFeedback } from './hooks/useAppFeedback';
import { OnboardingView } from './views/OnboardingView';
import { ReadyView } from './views/ReadyView';
import './services/identityHandlers';

const DevOverlayProvider = import.meta.env.DEV
  ? lazy(() => import('./dev/DevOverlayProvider'))
  : null;

function App() {
  const feedback = useAppFeedback();
  const overlayHost = useOverlayHost();
  const lifecycle = useAppLifecycle();
  const criticalRuntimeReady = useAppRuntime(lifecycle);

  const viewState = lifecycle.state === 'ready' && !criticalRuntimeReady
    ? 'resuming'
    : lifecycle.state;
  const surfaceTransition = useWindowSurface(viewState);

  return (
    <AppFeedbackContext.Provider value={feedback}>
      {surfaceTransition.contentSurface === 'ready' && <ReadyView lifecycle={lifecycle} />}
      {surfaceTransition.contentSurface === 'auth' && <OnboardingView lifecycle={lifecycle} />}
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
