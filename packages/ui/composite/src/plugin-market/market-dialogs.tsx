/**
 * Market dialogs: add-source form and uninstall confirmation with the
 * host-owned data-retention choice. Pure presentation; validation/submission
 * and removal are emitted through callbacks.
 */
import { useState } from 'react';
import { Button, Dialog, Radio, TextField } from '@peers-touch/ui';
import { resolveMarketIcon } from './market-icons';
import type { CompositeTranslate } from '../i18n';
import type { MarketIconName } from './plugin-market.types';

export interface AddSourceDialogProps {
  t: CompositeTranslate;
  icons?: Partial<Record<MarketIconName, React.ReactNode>>;
  onDismiss: () => void;
  onSubmit: (name: string, url: string) => Promise<{ ok: true } | { ok: false }> | { ok: true } | { ok: false };
}

/** Source creation dialog (prototype validates URL; real Host verifies). */
export function AddSourceDialog({ t, icons, onDismiss, onSubmit }: AddSourceDialogProps) {
  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [addError, setAddError] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const submitAddSource = async () => {
    setSubmitting(true);
    try {
      const result = await onSubmit(newName, newUrl.trim());
      if (result.ok) {
        onDismiss();
        return;
      }
      setAddError(true);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open
      width={520}
      title={t('market.source.addTitle')}
      onDismiss={onDismiss}
      footer={
        <>
          <Button actionId="plugins.source.add.cancel" emphasis="secondary" onActivate={onDismiss}>
            {t('market.source.addCancel')}
          </Button>
          <Button
            actionId="plugins.source.add.confirm"
            emphasis="primary"
            leading={resolveMarketIcon('plus', icons, 15)}
            onActivate={() => void submitAddSource()}
            availability={submitting ? { kind: 'disabled', reason: t('market.source.addConfirm') } : undefined}
          >
            {t('market.source.addConfirm')}
          </Button>
        </>
      }
    >
      <div className="pm-add-head">
        <span className="pm-add-icon">{resolveMarketIcon('link', icons, 20)}</span>
        <div>
          <div className="pm-add-desc">{t('market.source.addDesc')}</div>
        </div>
      </div>
      <div className="pm-field">
        <label htmlFor="pm-src-name">{t('market.source.addNameLabel')}</label>
        <TextField
          id="pm-src-name"
          value={newName}
          onValueChange={setNewName}
          placeholder={t('market.source.addNamePlaceholder')}
        />
      </div>
      <div className="pm-field">
        <label htmlFor="pm-src-url">{t('market.source.addUrlLabel')}</label>
        <TextField
          id="pm-src-url"
          value={newUrl}
          onValueChange={(v) => { setNewUrl(v); setAddError(false); }}
          placeholder={t('market.source.addUrlPlaceholder')}
          onEnter={() => void submitAddSource()}
          aria-invalid={addError ? true : undefined}
        />
        {addError && <div className="pm-field-error" role="alert">{t('market.source.addInvalid')}</div>}
      </div>
      <p className="pm-modal-note">{t('market.source.addNote')}</p>
    </Dialog>
  );
}

export interface UninstallTarget {
  id: string;
  name: string;
  isAgent: boolean;
}

interface UninstallDialogProps {
  target: UninstallTarget | null;
  deleteData: boolean;
  onDeleteDataChange: (value: boolean) => void;
  t: CompositeTranslate;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Uninstall confirmation with explicit keep/delete local-data choice. */
export function UninstallDialog({ target, deleteData, onDeleteDataChange, t, onCancel, onConfirm }: UninstallDialogProps) {
  return (
    <Dialog
      open={target !== null}
      width={440}
      title={target ? t('apps.uninstall.title', { name: target.name }) : t('apps.uninstall.fallbackTitle')}
      onDismiss={onCancel}
      footer={
        <>
          <Button actionId="apps.uninstall.cancel" emphasis="secondary" onActivate={onCancel}>
            {t('apps.uninstall.cancel')}
          </Button>
          <Button actionId="apps.uninstall.confirm" emphasis="primary" tone="danger" onActivate={onConfirm}>
            {t('apps.uninstall.confirm')}
          </Button>
        </>
      }
    >
      <div className="pm-uninstall">
        <p className="pm-uninstall-desc">
          {t('apps.uninstall.desc', { target: t(target?.isAgent ? 'apps.uninstall.kindAgent' : 'apps.uninstall.kindApp') })}
        </p>
        <div className="pm-uninstall-data" role="radiogroup" aria-label={t('apps.uninstall.dataAria')}>
          <Radio
            name="pm-uninstall-data"
            checked={!deleteData}
            onChange={() => onDeleteDataChange(false)}
            label={<span><b>{t('apps.uninstall.keepTitle')}</b><small>{t('apps.uninstall.keepDesc')}</small></span>}
          />
          <Radio
            name="pm-uninstall-data"
            checked={deleteData}
            onChange={() => onDeleteDataChange(true)}
            label={<span><b>{t('apps.uninstall.deleteTitle')}</b><small>{t('apps.uninstall.deleteDesc')}</small></span>}
          />
        </div>
      </div>
    </Dialog>
  );
}
