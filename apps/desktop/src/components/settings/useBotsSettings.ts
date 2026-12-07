import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BotAction, BotRegistryItem, BotsModel } from '@peers-touch/ui-composite/bots';
import { api } from '../../services/desktop_api';
import { useSettingsStore } from '../../store/settings';
import { useSessionStore } from '../../store/session';
import { useSocialChatStore } from '../../store/socialChat';
import { notifyError, notifySuccess } from '../../ui/feedback';

function initialModel(): BotsModel {
  return {
    bots: [], loading: true, error: null, busyPtid: null, createOpen: false,
    name: '', avatarName: '', creating: false, credential: null, rotatingBot: null,
    bindingBot: null, agents: [], draftAgentId: '', draftEnabled: true, bindingSaving: false,
    bindingError: null, agentsLoading: false, agentsError: null,
  };
}
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

/** Owner-scoped registry reads and commands; the shared surface owns no API state. */
export function useBotsSettings() {
  const { t, i18n } = useTranslation('settings');
  const epoch = useSessionStore(s => s.sessionEpoch);
  const agents = useSettingsStore(s => s.agents);
  const [state, setState] = useState(() => ({ epoch, model: initialModel(), avatarPath: '',
    readAfterChange: false }));

  const mounted = useRef(false);
  const revision = useRef(0);
  const command = useRef(false);
  const scope = useRef(epoch);
  scope.current = epoch;
  const current = useCallback((observed: number) => mounted.current && scope.current === observed
    && useSessionStore.getState().sessionEpoch === observed, []);
  const patch = useCallback((value: Partial<BotsModel>, observed = scope.current) => {
    if (current(observed)) setState(s => s.epoch === observed ? { ...s, model: { ...s.model, ...value } } : s);
  }, [current]);

  const load = useCallback(async (afterChange = false, reloadBinding = false) => {
    const observed = scope.current;
    const request = ++revision.current;
    patch({ loading: true, error: null }, observed);
    try {
      const response = await api.botList();
      if (!current(observed) || request !== revision.current) return;
      setState(s => ({
        ...s, readAfterChange: false, model: { ...s.model, bots: response.bots ?? [], loading: false, error: null,

          bindingBot: reloadBinding && s.model.bindingBot
            ? response.bots?.find(b => b.botPtid === s.model.bindingBot?.botPtid) ?? null : s.model.bindingBot,
          bindingError: reloadBinding ? null : s.model.bindingError },
      }));
    } catch (error) {
      if (!current(observed) || request !== revision.current) return;
      setState(s => ({ ...s, readAfterChange: afterChange,
        model: { ...s.model, loading: false, error: message(error) } }));
    }
  }, [current, patch]);


  useEffect(() => {
    mounted.current = true;
    command.current = false;
    setState({ epoch, model: initialModel(), avatarPath: '', readAfterChange: false });

    void load();
    return () => { mounted.current = false; revision.current++; };
  }, [epoch, load]);

  const model = state.epoch === epoch ? { ...state.model, agents, scopeKey: epoch,
    error: state.model.error ? `${state.readAfterChange
      ? t('settings.bots.savedListReadFailed') : t('settings.bots.loadFailed')} ${state.model.error}` : null,
  } : { ...initialModel(), agents: [], scopeKey: epoch };

  const avatarPath = state.epoch === epoch ? state.avatarPath : '';

  const loadAgents = async () => {
    const observed = scope.current;
    patch({ agentsLoading: true, agentsError: null });
    const result = await useSettingsStore.getState().loadAgents();
    if (current(observed) && result.status !== 'superseded') patch({
      agentsLoading: false, agentsError: result.status === 'failed' ? result.error : null,
    }, observed);
  };
  const replaceBot = (bot: BotRegistryItem, observed: number) => {
    if (current(observed)) setState(s => ({ ...s, model: {
      ...s.model, bots: s.model.bots.map(item => item.botPtid === bot.botPtid ? bot : item),
    } }));
  };
  const run = async (kind: 'row' | 'binding' | 'create', botPtid: string | undefined,
    work: (observed: number) => Promise<void>) => {
    if (command.current) return;
    const observed = scope.current;
    command.current = true;
    revision.current++; // An older read cannot overwrite a confirmed command.
    patch({ busyPtid: botPtid ?? null, creating: kind === 'create', loading: false,
      bindingSaving: kind === 'binding', bindingError: null });
    try {
      await work(observed);
    } catch (error) {
      if (current(observed)) {
        if (kind === 'binding') patch({ bindingError: message(error) }, observed);
        notifyError(message(error));
      }
      if (kind === 'row') throw error;
    } finally {
      if (current(observed)) {
        command.current = false;
        patch({ busyPtid: null, creating: false, bindingSaving: false }, observed);
      }
    }
  };

  const onAction = (action: BotAction, id?: string): unknown => {
    const bot = model.bots.find(b => b.botPtid === id);
    switch (action) {
      case 'retry': return load();
      case 'binding-reload': return load(false, true);
      case 'agents-retry': return loadAgents();
      case 'create-open': patch({ createOpen: true }); return;
      case 'create-close':
        if (!model.creating) {
          patch({ createOpen: false, name: '', avatarName: '' });
          setState(s => ({ ...s, avatarPath: '' }));
        } return;
      case 'pick-avatar': {
        const observed = scope.current;
        return api.pickImageFile().then(path => {
          if (path && current(observed)) {
            setState(s => ({ ...s, avatarPath: path, model: { ...s.model,
              avatarName: path.split(/[\\/]/).pop() ?? '' } }));
          }
        }).catch(error => { if (current(observed)) notifyError(message(error)); });
      }
      case 'create-submit':
        if (!model.name.trim()) return;
        return run('create', undefined, async observed => {
          const uploaded = avatarPath ? await api.botUploadAvatar(avatarPath) : null;
          if (!current(observed)) return;
          const response = await api.botCreate(model.name.trim(), uploaded?.url || undefined);
          if (!current(observed)) return;
          setState(s => ({ ...s, avatarPath: '', model: { ...s.model,
            bots: [...s.model.bots, response.bot], createOpen: false, name: '', avatarName: '',
            credential: { secret: response.secret, ingressUrl: response.ingressUrl } } }));
          await load(true);
        });
      case 'credential-close': patch({ credential: null }); return;
      case 'enable': case 'disable': case 'revoke':
        if (!bot || bot.state === 4) return;
        return run('row', id, async observed => {
          const response = await api.botSetState(bot.botPtid, action === 'enable' ? 2 : action === 'disable' ? 3 : 4);
          replaceBot(response.bot, observed);
          if (current(observed)) await load(true);
        }).catch(error => { if (action === 'revoke') throw error; });
      case 'rotate-open': if (bot && bot.state !== 4) patch({ rotatingBot: bot }); return;
      case 'rotate-close': if (!model.busyPtid) patch({ rotatingBot: null }); return;
      case 'rotate-submit':
        if (!model.rotatingBot) return;
        return run('row', model.rotatingBot.botPtid, async observed => {
          const response = await api.botRotateSecret(model.rotatingBot!.botPtid);
          patch({ rotatingBot: null, credential: { secret: response.secret, rotated: true } }, observed);
        }).catch(() => {});
      case 'avatar':
        if (!bot || bot.state === 4) return;
        return run('row', id, async observed => {
          const path = await api.pickImageFile();
          if (!path || !current(observed)) return;
          const uploaded = await api.botUploadAvatar(path);
          if (!current(observed)) return;
          const response = await api.botSetProfile(bot.botPtid, uploaded.url);
          replaceBot(response.bot, observed);
          if (current(observed)) {
            await useSocialChatStore.getState().loadPeerProfile(bot.botPtid, true);
            if (current(observed)) notifySuccess(i18n.t('settings.bots.avatarUpdated', { ns: 'settings' }));

          }
        }).catch(() => {});
      case 'bind-open':
        if (bot && bot.state !== 4) {
          patch({ bindingBot: bot, draftAgentId: bot.agentBinding?.agentId ?? '',
            draftEnabled: bot.agentBinding?.enabled ?? true, bindingError: null });
          void loadAgents();
        } return;
      case 'bind-close': if (!model.bindingSaving) patch({ bindingBot: null, bindingError: null }); return;
      case 'bind-save': case 'unbind': {
        const bound = model.bindingBot;
        if (!bound || action === 'bind-save' && !model.draftAgentId.trim()
          || action === 'unbind' && !bound.agentBinding) return;
        return run('binding', bound.botPtid, async observed => {
          const binding = action === 'bind-save'
            ? (await api.botAgentBindingSet(bound.botPtid, model.draftAgentId.trim(),
              model.draftEnabled, bound.agentBinding?.version ?? 0)).binding
            : (await api.botAgentBindingDelete(bound.botPtid, bound.agentBinding!.version), null);
          replaceBot({ ...bound, agentBinding: binding }, observed);
          patch({ bindingBot: null, bindingError: null }, observed);
          if (current(observed)) await load(true);
        });
      }
    }
  };
  return { model, avatarPath, intents: {
    onAction, onName: (name: string) => patch({ name }),
    onAgentId: (draftAgentId: string) => patch({ draftAgentId }),
    onBindingEnabled: (draftEnabled: boolean) => patch({ draftEnabled }),
  } };
}
