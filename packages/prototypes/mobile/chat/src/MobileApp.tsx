/**
 * MobileApp — clean Chinese mobile product surface on the latest peers-ui.
 *
 * Entry only. Implementation follows the same headless architecture as the
 * main product and the evidence harness:
 *   app/model.ts    domain entities + seed factory
 *   app/state.ts    pure reducer over a discriminated action union
 *   app/screens.tsx stateless views
 *   app/CallScreen            full-screen call overlay
 *
 * Device chrome (status bar, nav bar, tab bar, bottom sheet) and every
 * control shape come from @peers-touch/ui; ma-* CSS only lays pages out.
 */
import './mobile-app.css';
import { northStarVariables, UIProvider } from '@peers-touch/ui';
import { MobileAppView } from './app/MobileAppView';
import type { ProductScenario } from './app/model';

export function MobileApp({ scenario }: { scenario?: ProductScenario } = {}) {
  const requested = new URLSearchParams(window.location.search).get('scenario');
  const agentScenarios: ProductScenario[] = ['agent', 'agent-empty', 'agent-directory', 'agent-scope-denied',
    'agent-approval', 'agent-expired', 'agent-clarification', 'agent-offline', 'agent-model-missing',
    'agent-upload-error', 'agent-material-unknown', 'agent-profile-conflict', 'agent-long-content', 'agent-command-unknown',
    'agent-material-snapshot', 'agent-material-revoked', 'agent-desktop-approval', 'agent-desktop-offline',
    'agent-desktop-reconnect', 'agent-desktop-readonly', 'agent-desktop-result', 'agent-desktop-local-file'];
  const selected = scenario ?? (agentScenarios.includes(requested as ProductScenario) ? requested as ProductScenario : 'default');
  const theme = new URLSearchParams(window.location.search).get('theme') === 'dark' ? 'dark' : 'light';
  // Own provider inside the phone frame so Dialog/Menu/Popover portals mount
  // within the phone screen (data-phone-body), not the outer board host.
  return (
    <UIProvider theme={theme} inputFocus="explicit" className="ma-scope pt-north-star"
      style={northStarVariables(theme, { material: 'flat' })}>
      <MobileAppView scenario={selected} />
    </UIProvider>
  );
}

export default MobileApp;
