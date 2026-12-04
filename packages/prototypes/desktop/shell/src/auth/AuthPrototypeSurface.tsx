import { AuthSurface, type AuthSurfaceProps } from '@peers-touch/ui-composite/auth';
import peersAppIcon from '../../../../../../apps/desktop/src/assets/peers-app-icon.png';

export function AuthPrototypeSurface({ model, intents, t }: Omit<AuthSurfaceProps, 'brand'>) {
  return <AuthSurface model={model} intents={intents} t={t}
    brand={{ logoSrc: peersAppIcon, name: 'Peers' }} />;
}
