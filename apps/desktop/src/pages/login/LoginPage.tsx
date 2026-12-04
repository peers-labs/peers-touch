import { AuthSurface } from '@peers-touch/ui-composite/auth';
import { BRANDING } from '../../branding';
import { useLoginSurface } from './useLoginSurface';
import type { LoginPageProps } from './useLoginController';

export function LoginPage(props: LoginPageProps) {
  const surface = useLoginSurface(props);
  return <AuthSurface model={surface.model} intents={surface.intents} t={surface.t}
    brand={{ logoSrc: BRANDING.logos.appIcon, name: BRANDING.appName }} />;
}
