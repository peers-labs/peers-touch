import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Icon, Text } from '@peers-touch/ui';
import type { ComputerUseMacPermissions } from '@peers-touch/ui-composite/computer-use';
import { diagnosticInvoke } from '../../kernel/runtimeDiagnostics';
import { SettingsRow, SettingsSection } from './SettingsLayout';
import './ComputerUseSettingsSection.css';

interface ComputerUseStatusReply {
  available?: boolean;
  reason?: string;
  macPermissions?: ComputerUseMacPermissions | null;
}

interface DiagnosticEnvelope {
  ok: boolean;
  data?: { status: string };
  error?: { message?: string };
}

async function invokeComputerUseStatus(): Promise<ComputerUseStatusReply> {
  const response = await diagnosticInvoke<DiagnosticEnvelope>(
    'agent_computer_use_status',
  );
  if (!response.ok || !response.data) {
    throw new Error(response.error?.message || 'agent_computer_use_status unavailable');
  }
  return JSON.parse(response.data.status) as ComputerUseStatusReply;
}

async function requestComputerUsePermissions(): Promise<ComputerUseStatusReply> {
  const response = await diagnosticInvoke<DiagnosticEnvelope>(
    'agent_computer_use_request_permissions',
  );
  if (!response.ok || !response.data) {
    throw new Error(response.error?.message || 'agent_computer_use_request_permissions failed');
  }
  return JSON.parse(response.data.status) as ComputerUseStatusReply;
}

/**
 * Configuration home for Computer use. The chat surface no longer carries a
 * manual entry: the agent invokes the computer_* tools itself when a task
 * needs the desktop, and this card only reports/grants the macOS TCC grants.
 */
export function ComputerUseSettingsSection() {
  const { t } = useTranslation('agent');
  const [permissions, setPermissions] = useState<ComputerUseMacPermissions | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    invokeComputerUseStatus()
      .then((status) => {
        if (cancelled) return;
        setPermissions(status.macPermissions ?? null);
        setError(status.reason ?? null);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const authorize = async () => {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const status = await requestComputerUsePermissions();
      setPermissions(status.macPermissions ?? null);
      setError(status.reason ?? null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  };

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
