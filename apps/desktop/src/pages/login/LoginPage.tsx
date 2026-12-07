import { useContext } from 'react';
import { AuthSurface } from '@peers-touch/ui-composite/auth';
import { BRANDING } from '../../branding';
import { AppFeedbackContext } from '../../hooks/useAppFeedback';
import { useLoginSurface } from './useLoginSurface';
import type { LoginPageProps } from './useLoginController';

export function LoginPage(props: LoginPageProps) {
  const surface = useLoginSurface(props);
  const feedback = useContext(AppFeedbackContext);
  return <AuthSurface model={surface.model} intents={surface.intents} t={surface.t}
    brand={{ logoSrc: BRANDING.logos.appIcon, name: BRANDING.appName }} feedback={feedback ?? undefined} />;
}
