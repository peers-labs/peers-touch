import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Store, Plus, RefreshCw } from 'lucide-react';

import { Alert, Button, Field, IconButton, TextField } from '@peers-touch/ui';

import { extensibilityApi, type SourceKind, type SourceRecord } from '../../extensibility/api';
import { useScopedFeedback } from '../../hooks/useAppFeedback';
import { requestMarketSource } from '../plugin-market/pluginMarketProjection';
import { SettingsSection } from './SettingsLayout';

/** Stable resource id of the built-in official tap; mirrors the Rust constant.
 *  Only the id is shared — the canonical URL/name are owned by the kernel. */
export const OFFICIAL_SOURCE_ID = 'peers-plugins';
/** Identity of the standalone storefront applet shipped by the official tap.
 *  Shared by the rail entry and the intrinsic market projection; the applet is
 *  installed from the market catalog, never from the source-management card. */
export const OFFICIAL_STOREFRONT_PLUGIN_ID = 'peers.storefront';
/** Canonical host/path identity of the pinned tap; mirrors
 *  OFFICIAL_SOURCE_LOCATOR + store_gateway::canonical_git_identity. */
const OFFICIAL_LOCATOR_IDENTITY = 'github.com/peers-labs/peers-plugins';

type Api = Pick<
  typeof extensibilityApi,
  | 'listSources'
  | 'registerSource'
  | 'removeSource'
  | 'listSourceEntries'
  | 'installSourcePlugin'
  | 'restoreOfficialSource'
>;

type BusyAction =
  | { kind: 'add' }
  | { kind: 'remove'; id: string }
  | { kind: 'restore-official' }
  | null;

interface AddSourceValues {
  name: string;
  locator: string;
}

/** Local-only mirror of the kernel transport heuristic for the live hint;
 *  the kernel remains authoritative and re-infers on register (unit-tested). */
function inferSourceKind(locator: string): SourceKind {
  const value = locator.trim();
  const isUrl = value.includes('://');
  const isScpLike = value.includes('@') && value.includes(':') && !value.startsWith('/');
  return isUrl || isScpLike ? 'git' : 'local';
}

function stripGitSuffix(value: string): string {
  let result = value.trim();
  while (result.endsWith('/')) result = result.slice(0, -1);
  if (result.length >= 4 && result.slice(-4).toLowerCase() === '.git') {
    result = result.slice(0, -4);
  }
  return result;
}

/** Transport-independent `host/org/repo` identity for remote Git locators,
 *  mirroring the Rust canonical_git_identity. Returns null for local paths. */
function canonicalGitIdentity(locator: string): string | null {
  const value = locator.trim();
  let authority = '';
  let path = '';
  if (value.includes('://')) {
    const rest = value.split('://')[1] ?? '';
    const withoutUser = rest.includes('@') ? (rest.split('@').pop() ?? '') : rest;
    const slash = withoutUser.indexOf('/');
    if (slash === -1) return null;
    authority = withoutUser.slice(0, slash);
    path = withoutUser.slice(slash + 1);
  } else if (value.includes('@') && value.includes(':') && !value.startsWith('/')) {
    const afterUser = value.split('@').pop() ?? '';
    const colon = afterUser.indexOf(':');
    if (colon === -1) return null;
    authority = afterUser.slice(0, colon);
    path = afterUser.slice(colon + 1);
  } else {
    return null;
  }
  const host = authority.split(':')[0]?.trim().toLowerCase() ?? '';
  const repoPath = stripGitSuffix(path).replace(/^\/+|\/+$/g, '');
  if (!host || !repoPath) return null;
  return `${host}/${repoPath}`;
}

/** Mirror of the kernel duplicate-detection key (transport-aware for Git). */
function normalizeLocatorKey(locator: string): string {
  return canonicalGitIdentity(locator) ?? stripGitSuffix(locator);
}

/** True only when the locator is the pinned official repository in any
 *  HTTPS/SSH/SCP spelling (exact host+path, never a substring match). */
export function isOfficialLocator(locator: string): boolean {
  return canonicalGitIdentity(locator) === OFFICIAL_LOCATOR_IDENTITY;
}

/** Structural pre-flight mirror of the kernel validate_source_locator.
 *  Returns an error code the UI maps to a localized message, or null when
 *  the locator is acceptable. Local paths (spaces/`:` included) are allowed. */
export function validateLocatorFormat(locator: string): 'required' | 'malformed' | null {
  const value = locator.trim();
  if (!value) return 'required';
  if (/[\u0000-\u001F\u007F]/.test(value)) return 'malformed';
  if (value.includes('://')) {
    const scheme = value.split('://')[0] ?? '';
    const rest = value.split('://')[1] ?? '';
    if (!scheme || /\s/.test(scheme)) return 'malformed';
    const withoutUser = rest.includes('@') ? (rest.split('@').pop() ?? '') : rest;
    const authority = withoutUser.split('/')[0] ?? '';
    if (!authority) return 'malformed';
  } else if (value.includes('@') && value.includes(':') && !value.startsWith('/')) {
    const afterUser = value.split('@').pop() ?? value;
    const colon = afterUser.indexOf(':');
    const host = afterUser.slice(0, colon);
    const path = afterUser.slice(colon + 1);
    if (!host || !path) return 'malformed';
  }
  return null;
}

/** Collapsed-by-default add-source form: a display name and one locator. The
 *  kernel mints the id and infers git/local from the locator. */
export function AddSourceForm({
  busy,
  onSubmit,
}: {
  readonly busy: boolean;
  readonly onSubmit: (values: AddSourceValues) => void | Promise<void>;
}) {
  const { t } = useTranslation('settings');
  const [name, setName] = useState('');
  const [locator, setLocator] = useState('');
  const [formatError, setFormatError] = useState<'required' | 'malformed' | null>(null);
  const detected = inferSourceKind(locator);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedLocator = locator.trim();
    if (busy) return;
    const issue = validateLocatorFormat(trimmedLocator);
    if (issue) {
      setFormatError(issue);
      return;
    }
    setFormatError(null);
    void onSubmit({ name: name.trim(), locator: trimmedLocator });
  };

  return (
    <form
      data-pt-source-add
      onSubmit={submit}
      style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
    >
      <Field label={t('settings.extensions.sourcesName')}>
        <TextField
          data-pt-source-name
          type="text"
          value={name}
          placeholder={t('settings.extensions.sourcesNamePlaceholder')}
          onValueChange={setName}
        />
      </Field>
      <Field
        label={t('settings.extensions.sourcesLocator')}
        required
        description={
          <span data-pt-source-kind-hint={detected}>
            {t('settings.extensions.sourcesKindAutoHint')}
            {' · '}
            {detected === 'git'
              ? t('settings.extensions.installKindGit')
              : t('settings.extensions.installKindLocal')}
          </span>
        }
      >
        <TextField
          data-pt-source-locator
          type="text"
          required
          value={locator}
          aria-invalid={formatError !== null}
          placeholder={t('settings.extensions.sourcesLocatorPlaceholder')}
          onValueChange={(value) => {
            setLocator(value);
            if (formatError) setFormatError(null);
          }}
        />
      </Field>
      {formatError ? (
        <Alert tone="danger" data-pt-source-locator-error>
          {formatError === 'required'
            ? t('settings.extensions.sourcesLocatorRequired')
            : t('settings.extensions.sourcesLocatorInvalid')}
        </Alert>
      ) : null}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end' }}>
        <Button
          actionId="settings.extensions.add-source-submit"
          data-pt-source-add-submit
          behavior="submit"
          emphasis="primary"
          density="normal"
          leading={busy ? <RefreshCw size={15} className="spin" /> : <Plus size={15} />}
          label={t('settings.extensions.sourcesAdd')}
          availability={busy ? { kind: 'disabled', reason: t('settings.extensions.sourcesAdd') } : undefined}
        />
      </div>
    </form>
  );
}

/**
 * Source-level entry into the built-in plugin market. Sources own their tap;
 * the catalog is browsed and installed inside the market surface, never
 * enumerated inline in Settings (a tap can carry hundreds of plugins).
 */
function OpenInMarketButton({
  sourceId,
  onOpenMarket,
}: {
  readonly sourceId: string;
  readonly onOpenMarket?: (sourceId: string) => void;
}) {
  const { t } = useTranslation('settings');
  const open = () => {
    requestMarketSource(sourceId);
    if (onOpenMarket) {
      onOpenMarket(sourceId);
      return;
    }
    // Fallback for standalone renders outside the page host: navigate by hash.
    try {
      window.location.hash = '#/plugins';
    } catch {
      // Non-browser/test environments have no hash router.
    }
  };
  return (
    <Button
      actionId={`settings.extensions.open-market.${sourceId}`}
      data-pt-source-open-market={sourceId}
      emphasis="secondary"
      density="compact"
      leading={<Store size={14} />}
      label={t('settings.extensions.sourcesOpenInMarket')}
      onClick={open}
    />
  );
}

/**
 * Source registry management for the UEA kernel. This is a projection over the
 * same records.json-backed commands as the install kernel — it never owns a
 * second source store. The official tap is bootstrapped by the native kernel;
 * this surface lists, adds and removes taps. Plugin installation lives in the
 * intrinsic market catalog (including the standalone storefront applet).
 */
export function PluginSourcesSection({
  api = extensibilityApi,
  onOpenMarket,
  refreshKey = 0,
}: {
  readonly api?: Api;
  /** Opens the built-in market focused on the given source id. */
  readonly onOpenMarket?: (sourceId: string) => void;
  /** Bump to re-read install state after a mutation in the installed panel. */
  readonly refreshKey?: number;
}) {
  const { t } = useTranslation('settings');
  const [sources, setSources] = useState<SourceRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [busy, setBusy] = useState<BusyAction>(null);
  // Transient action feedback goes through the single window feedback stack;
  // this section no longer keeps a persistent inline notice card.
  const feedback = useScopedFeedback();

  const refresh = useCallback(async () => {
    try {
      const next = await api.listSources();
      setSources(next);
    } catch {
      feedback.error(t('settings.extensions.sourcesLoadFailed'));
    } finally {
      setLoaded(true);
    }
  }, [api, t, feedback]);

  useEffect(() => {
    void refresh();
  }, [refresh, refreshKey]);

  const addSource = async (values: AddSourceValues) => {
    if (busy) return;
    if (
      sources.some(
        (source) => normalizeLocatorKey(source.locator) === normalizeLocatorKey(values.locator),
      )
    ) {
      feedback.error(t('settings.extensions.sourcesAlreadyExists'));
      return;
    }
    setBusy({ kind: 'add' });
    try {
      await api.registerSource(values);
      setFormOpen(false);
      await refresh();
    } catch {
      feedback.error(t('settings.extensions.sourcesAddFailed'));
    } finally {
      setBusy(null);
    }
  };

  const removeSource = async (id: string) => {
    if (busy) return;
    setBusy({ kind: 'remove', id });
    try {
      await api.removeSource(id);
      await refresh();
    } catch {
      feedback.error(t('settings.extensions.sourcesRemoveFailed'));
    } finally {
      setBusy(null);
    }
  };

  const restoreOfficial = async () => {
    if (busy) return;
    setBusy({ kind: 'restore-official' });
    try {
      await api.restoreOfficialSource();
      // Restoring returns the section to its default state: the official card
      // reappears / the badge becomes trusted, which is the confirmation. A
      // success card here contradicted the (now removed) empty-state line.
      await refresh();
    } catch {
      feedback.error(t('settings.extensions.sourcesRestoreFailed'));
    } finally {
      setBusy(null);
    }
  };

  const official = sources.find((source) => source.id === OFFICIAL_SOURCE_ID);
  // The official tap owns its dedicated card (provenance + removal); the list
  // below projects only operator-added sources to avoid showing it twice.
  const userSources = sources.filter((source) => source.id !== OFFICIAL_SOURCE_ID);
  const restoreBusy = busy?.kind === 'restore-official';
  // A reserved id bound to a non-pinned locator is not official provenance.
  const officialTrusted = official ? isOfficialLocator(official.locator) : false;

  return (
    <SettingsSection
      icon={<Store size={18} />}
      title={t('settings.extensions.sourcesTitle')}
      subtitle={t('settings.extensions.sourcesSubtitle')}
      extra={
        <IconButton
          actionId="settings.extensions.toggle-add-source"
          data-pt-source-add-toggle="true"
          iconId={formOpen ? 'close' : 'plus'}
          label={formOpen ? t('settings.extensions.lifecycleCancel') : t('settings.extensions.sourcesAdd')}
          emphasis="secondary"
          density="compact"
          aria-expanded={formOpen}
          onClick={() => setFormOpen((open) => !open)}
        />
      }
    >
      <div data-pt-sources style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {official ? (
          <div
            data-pt-official-source
            style={{
              display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, rowGap: 10,
              padding: '10px 12px', borderRadius: 10, background: 'rgba(47,106,80,0.07)',
            }}
          >
            <div style={{ flex: '1 1 220px', minWidth: 0 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, fontSize: 13.5, fontWeight: 600 }}>
                {t('settings.extensions.sourcesOfficialName')}
                <span
                  data-pt-official-badge={officialTrusted ? 'trusted' : 'unverified'}
                  style={{
                    fontSize: 10.5, fontWeight: 700,
                    color: officialTrusted ? '#2f6a50' : 'var(--pt-danger)',
                    border: `1px solid ${officialTrusted ? 'rgba(47,106,80,0.4)' : 'color-mix(in srgb, var(--pt-danger) 40%, transparent)'}`,
                    borderRadius: 999, padding: '1px 8px',
                  }}
                >
                  {officialTrusted
                    ? t('settings.extensions.sourcesOfficialBadge')
                    : t('settings.extensions.sourcesOfficialUnverified')}
                </span>
              </div>
              <div style={{ fontSize: 12, opacity: 0.65, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {official.locator}
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8, flex: '1 1 auto', minWidth: 0 }}>
              {!officialTrusted ? (
                <Button
                  actionId="settings.extensions.restore-official-source"
                  data-pt-restore-official
                  emphasis="primary"
                  density="normal"
                  leading={restoreBusy ? <RefreshCw size={15} className="spin" /> : <RefreshCw size={15} />}
                  label={t('settings.extensions.sourcesRestoreOfficial')}
                  availability={restoreBusy ? { kind: 'disabled', reason: t('settings.extensions.sourcesRestoreOfficial') } : undefined}
                  onClick={() => void restoreOfficial()}
                />
              ) : null}
              <IconButton
                actionId="settings.extensions.remove-official-source"
                data-pt-source-remove={OFFICIAL_SOURCE_ID}
                iconId="delete"
                label={t('settings.extensions.sourcesRemove')}
                emphasis="quiet"
                tone="danger"
                density="compact"
                availability={busy?.kind === 'remove' && busy.id === OFFICIAL_SOURCE_ID
                  ? { kind: 'disabled', reason: t('settings.extensions.sourcesRemove') }
                  : undefined}
                onClick={() => void removeSource(OFFICIAL_SOURCE_ID)}
              />
            </div>
          </div>
        ) : null}

        {loaded && !official ? (
          <div
            data-pt-restore-official-card
            style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
              padding: '10px 12px', borderRadius: 10, border: '1px dashed rgba(47,106,80,0.45)',
              background: 'rgba(47,106,80,0.04)',
            }}
          >
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                {t('settings.extensions.sourcesRestoreOfficialTitle')}
              </div>
              <div style={{ fontSize: 12, opacity: 0.65, marginTop: 2 }}>
                {t('settings.extensions.sourcesRestoreOfficialHint')}
              </div>
            </div>
            <Button
              actionId="settings.extensions.restore-official-source"
              data-pt-restore-official
              emphasis="secondary"
              density="compact"
              leading={restoreBusy ? <RefreshCw size={14} className="spin" /> : <RefreshCw size={14} />}
              label={t('settings.extensions.sourcesRestoreOfficial')}
              availability={restoreBusy ? { kind: 'disabled', reason: t('settings.extensions.sourcesRestoreOfficial') } : undefined}
              onClick={() => void restoreOfficial()}
            />
          </div>
        ) : null}

        <ul data-pt-source-list style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {!loaded ? (
            <li style={{ fontSize: 12.5, opacity: 0.6 }}>{t('settings.extensions.sourcesLoading')}</li>
          ) : userSources.length === 0 ? null : (
            userSources.map((source) => {
              const removing = busy?.kind === 'remove' && busy.id === source.id;
              return (
                <li
                  key={source.id}
                  data-pt-source-row={source.id}
                  style={{
                    display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, rowGap: 8,
                    padding: '8px 12px', borderRadius: 10, border: '1px solid #e4e9e6',
                  }}
                >
                  <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>{source.name}</div>
                    <div style={{ fontSize: 11.5, opacity: 0.65, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {source.kind === 'git'
                        ? t('settings.extensions.installKindGit')
                        : t('settings.extensions.installKindLocal')}
                      {' · '}{source.locator}
                    </div>
                  </div>
                  <OpenInMarketButton sourceId={source.id} onOpenMarket={onOpenMarket} />
                  <IconButton
                    actionId={`settings.extensions.remove-source.${source.id}`}
                    data-pt-source-remove={source.id}
                    iconId="delete"
                    label={t('settings.extensions.sourcesRemove')}
                    emphasis="quiet"
                    tone="danger"
                    density="compact"
                    availability={removing ? { kind: 'disabled', reason: t('settings.extensions.sourcesRemove') } : undefined}
                    onClick={() => void removeSource(source.id)}
                  />
                </li>
              );
            })
          )}
        </ul>

        {formOpen ? (
          <AddSourceForm busy={busy?.kind === 'add'} onSubmit={addSource} />
        ) : null}
      </div>
    </SettingsSection>
  );
}
