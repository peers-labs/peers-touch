import { AuthSurface, type AuthSurfaceProps } from '@peers-touch/ui-composite/auth';
import peersAppIcon from '../../../../../../../apps/desktop/src/assets/peers-app-icon.png';

export function AuthPrototypeSurface({ model, intents, t, feedback }: Omit<AuthSurfaceProps, 'brand'>) {
  return <AuthSurface model={model} intents={intents} t={t} feedback={feedback}
    brand={{ logoSrc: peersAppIcon, name: 'Peers' }} />;
}
