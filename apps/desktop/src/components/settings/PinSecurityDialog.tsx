import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Dialog, Flex, Spin, Text } from '@peers-touch/ui';
import { ShieldCheck } from 'lucide-react';
import { PinInput } from '../common/PinInput';
import { api } from '../../services/desktop_api';
import { notifySuccess } from '../../ui/feedback';

export const PIN_LENGTH = 6;

export type PinSecurityMode = 'set' | 'change' | 'remove';

type PinStep = 'verify' | 'create' | 'confirm';

function initialStep(mode: PinSecurityMode): PinStep {
  // Setting a PIN starts at creation; changing/removing must verify first.
  return mode === 'set' ? 'create' : 'verify';
}

export interface PinSecurityDialogProps {
  mode: PinSecurityMode;
  accountId: string;
  onClose: () => void;
  /** Refresh the active account snapshot after a credential mutation. */
  onAccountChanged: () => Promise<void> | void;
}

/**
 * Shell-owned PIN workflow for set / change / remove.
 *
 * The multi-step state machine (verify → create → confirm, mismatch back to
 * create, API failure clears and refocuses) is preserved from the former
 * inline SecuritySection implementation, while the digit entry itself is the
 * shared canonical PinInput. The component is remounted per open by its
 * parent, so all workflow state starts clean.
 */
export function PinSecurityDialog({ mode, accountId, onClose, onAccountChanged }: PinSecurityDialogProps) {
  const { t } = useTranslation('settings');
  const [step, setStep] = useState<PinStep>(() => initialStep(mode));
  const [verifiedPin, setVerifiedPin] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  // Bumping nonce remounts PinInput, clearing its internal digits and
  // refocusing the first cell after a mismatch or rejected attempt.
  const [nonce, setNonce] = useState(0);
  // Re-entry guard for the PinInput auto-complete timer; stays independent of
  // the `saving` render state so the completion callback identity is stable.
  const busyRef = useRef(false);

  const mismatchError = t('settings.security.pinMismatch', {
    defaultValue: 'PINs do not match. Try again.',
  });

  const title = (() => {
    if (mode === 'set') {
      return step === 'confirm'
        ? t('settings.security.confirmPin', { defaultValue: 'Confirm PIN' })
        : t('settings.security.setPin', { defaultValue: 'Set PIN' });
    }
    if (mode === 'change') {
      if (step === 'verify') return t('settings.security.enterCurrentPin', { defaultValue: 'Enter Current PIN' });
      if (step === 'create') return t('settings.security.enterNewPin', { defaultValue: 'Enter New PIN' });
      return t('settings.security.confirmNewPin', { defaultValue: 'Confirm New PIN' });
    }
    return t('settings.security.enterPinToRemove', { defaultValue: 'Enter PIN to Remove' });
  })();

  const hint = step === 'confirm'
    ? t('settings.security.confirmHint', { defaultValue: 'Enter the same PIN again to confirm.' })
    : step === 'verify'
      ? t('settings.security.verifyHint', { defaultValue: 'Enter your current PIN to continue.' })
      : t('settings.security.createHint', { defaultValue: 'Choose a 6-digit PIN.' });

  const restartEntry = useCallback((nextStep?: PinStep) => {
    if (nextStep) setStep(nextStep);
    setNonce((value) => value + 1);
  }, []);

  const handleComplete = useCallback(async (pin: string) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setSaving(true);
    setError('');

    try {
      if (mode === 'set') {
        if (step === 'create') {
          setVerifiedPin(pin);
          setStep('confirm');
          return;
        }
        if (pin !== verifiedPin) {
          setError(mismatchError);
          restartEntry('create');
          return;
        }
        await api.accountSetPin(accountId, verifiedPin);
        await onAccountChanged();
        notifySuccess(t('settings.security.pinSetSuccess', { defaultValue: 'PIN has been set successfully.' }));
        onClose();
        return;
      }

      if (mode === 'change') {
        if (step === 'verify') {
          await api.accountUnlock(accountId, pin);
          setStep('create');
          return;
        }
        if (step === 'create') {
          setVerifiedPin(pin);
          setStep('confirm');
          return;
        }
        if (pin !== verifiedPin) {
          setError(mismatchError);
          restartEntry('create');
          return;
        }
        await api.accountSetPin(accountId, verifiedPin);
        await onAccountChanged();
        notifySuccess(t('settings.security.pinChangedSuccess', { defaultValue: 'PIN has been changed successfully.' }));
        onClose();
        return;
      }

      // remove: verify the current PIN, then drop protection.
      await api.accountRemovePin(accountId, pin);
      await onAccountChanged();
      notifySuccess(t('settings.security.pinRemovedSuccess', { defaultValue: 'PIN has been removed.' }));
      onClose();
    } catch (err: unknown) {
      const fallback = t('settings.security.pinOperationFailed', {
        defaultValue: 'Operation failed. Please try again.',
      });
      setError(err instanceof Error && err.message ? err.message : fallback);
      restartEntry();
    } finally {
      busyRef.current = false;
      setSaving(false);
    }
  }, [
    mode, step, verifiedPin, accountId, mismatchError, onAccountChanged, onClose, restartEntry, t,
  ]);

  return (
    <Dialog
      open
      onDismiss={onClose}
      title={title}
      width={360}
      closeLabel={t('settings.danger.confirmCancel')}
      contentStyle={{ padding: '32px 24px 24px' }}
    >
      <Flex align="center" gap={20}>
        <span className="sc-pin-dialog__icon">
          <ShieldCheck size={24} />
        </span>

        <Flex align="center" gap={4}>
          <Text strong style={{ fontSize: 18 }}>{title}</Text>
          <Text tone="secondary" style={{ fontSize: 13, textAlign: 'center' }}>
            {hint}
          </Text>
        </Flex>

        <Flex direction="row" gap={8} justify="center" style={{ margin: '8px 0' }}>
          <PinInput
            key={`${mode}-${step}-${nonce}`}
            length={PIN_LENGTH}
            onComplete={handleComplete}
            disabled={saving}
            autoFocus
          />
        </Flex>

        {error && (
          <Text tone="danger" style={{ fontSize: 13 }}>{error}</Text>
        )}

        {saving && <Spin active size="small" />}
      </Flex>
    </Dialog>
  );
}
