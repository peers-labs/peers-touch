import { useTranslation } from 'react-i18next';
import { Button, Icon, Text } from '@peers-touch/ui';
import { useComputerUseControl } from '../../services/computerUseControl';
import { SettingsRow, SettingsSection } from './SettingsLayout';
import './ComputerUseSettingsSection.css';

/**
 * Configuration home for Computer use. The chat surface no longer carries a
 * manual entry: the agent invokes the computer_* tools itself when a task
 * needs the desktop, and this card only reports/grants the macOS TCC grants.
 */
export function ComputerUseSettingsSection() {
  const { t } = useTranslation('agent');
  // This view consumes the same native permission owner as active tasks.
  // Reconciliation observes grants/revocations even while Settings stays open.
  const {
    macPermissions: permissions, loading, permissionsPending: pending, reason: error,
    requestPermissions: authorize,
  } = useComputerUseControl(undefined, undefined, 'settings');

  const accessibilityGranted = permissions?.accessibility === true;
  const screenRecordingGranted = permissions?.screenRecording === true;
  const allGranted = accessibilityGranted && screenRecordingGranted;

  // Native readiness reasons are stable codes; present the same localized
  // guidance as the in-task Computer Use surface instead of the raw code.
  const reasonText = error
    ? error.includes('COMPUTER_OS_PERMISSION_REQUIRED')
      ? t('agent.computerUse.permissionRequired')
      : error.startsWith('COMPUTER_DRIVER_')
        ? t('agent.computerUse.driverUnavailable')
        : error
    : null;

  return (
    <SettingsSection
      icon={<Icon iconId="monitor" size={18} />}
      title={t('agent.computerUse.title')}
      subtitle={t('agent.computerUse.settings.description')}
      extra={
        <Button
          actionId="computer.settings.authorize"
          density="compact"
          emphasis={allGranted ? 'quiet' : 'primary'}
          label={t('agent.computerUse.authorize')}
          execution={pending ? 'pending' : 'idle'}
          onActivate={() => void authorize()}
        />
      }
    >
      <SettingsRow label={t('agent.computerUse.accessibility')}>
        <span className="pt-computer-perm-status" data-granted={accessibilityGranted || undefined}>
          <span className="pt-computer-perm-status__dot" aria-hidden="true" />
          <Text tone={accessibilityGranted ? 'secondary' : 'warning'}>
            {accessibilityGranted
              ? t('agent.computerUse.granted')
              : t('agent.computerUse.missing')}
          </Text>
        </span>
      </SettingsRow>
      <SettingsRow label={t('agent.computerUse.screenRecording')}>
        <span className="pt-computer-perm-status" data-granted={screenRecordingGranted || undefined}>
          <span className="pt-computer-perm-status__dot" aria-hidden="true" />
          <Text tone={screenRecordingGranted ? 'secondary' : 'warning'}>
            {screenRecordingGranted
              ? t('agent.computerUse.granted')
              : t('agent.computerUse.missing')}
          </Text>
        </span>
      </SettingsRow>
      {loading && !permissions && (
        <Text tone="muted" className="pt-computer-perm-hint">
          {t('agent.computerUse.settings.checking')}
        </Text>
      )}
      {reasonText && <Text tone="warning" className="pt-computer-perm-hint">{reasonText}</Text>}
    </SettingsSection>
  );
}
