import { UIProvider, northStarVariables } from '@peers-touch/ui';
import { usePrefs } from '../../prefs';
import { CronSection } from './sections/CronSection';
import '../agent.css';
import './cron-demo.css';

export function CronToolbarDemo() {
  const prefs = usePrefs();
  const theme = prefs.theme === 'dark' ? 'dark' : 'light';
  return (
    <UIProvider theme={theme} style={northStarVariables(theme, { material: 'flat' })} className="cron-demo">
      <CronSection />
    </UIProvider>
  );
}
