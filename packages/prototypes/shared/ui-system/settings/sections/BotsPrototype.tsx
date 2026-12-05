import { useEffect, useState } from 'react';
import { AgentAvatar, FilePickButton, Icon } from '@peers-touch/ui';
import { BotsSurface, type BotAction, type BotRegistryItem, type BotsModel } from '@peers-touch/ui-composite/bots';
import { usePrefs } from '../../prefs';

const storageKey = 'peers.prototype.northstar.registry-bots.v1';
const initialBots: BotRegistryItem[] = [
  { botPtid: 'bot-build', name: 'Build Bot', publishingId: 'program/build', state: 2, rateLimitPerMinute: 60 },
  { botPtid: 'bot-release', name: 'Release Bot', publishingId: 'program/release', state: 3, rateLimitPerMinute: 30 },
];
function loadBots(): BotRegistryItem[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (!Array.isArray(saved)) return initialBots;
    return saved.filter(item => item && typeof item.name === 'string' && typeof item.publishingId === 'string')
      .map(item => ({ ...item, botPtid: item.botPtid ?? item.id,
        state: typeof item.state === 'number' ? item.state : item.state === 'revoked' ? 4 : item.state === 'disabled' ? 3 : 2 }));
  } catch { return initialBots; }
}
const secret = () => `ptb_preview_${Date.now().toString(36)}`;
function readAvatar(file: File, done: (source: string) => void) {
  const reader = new FileReader();
  reader.onload = () => { if (typeof reader.result === 'string') done(reader.result); };
  reader.readAsDataURL(file);
}
const baseModel = (): BotsModel => {
  const state = new URLSearchParams(location.search).get('botsState');
  return {
    bots: ['loading', 'error', 'empty'].includes(state ?? '') ? [] : loadBots(),
    loading: state === 'loading', error: state === 'error' ? 'Could not reach the Station.' : null,
    busyPtid: null, createOpen: false, name: '', avatarName: '', creating: false, credential: null,
    rotatingBot: null, bindingBot: null, agents: [{ id: 'agent-helper', name: 'Helper' }],
    draftAgentId: '', draftEnabled: true, bindingSaving: false,
  };
};
export function BotsPrototype() {
  const { locale } = usePrefs();
  const [m, setModel] = useState<BotsModel>(baseModel);
  const [avatar, setAvatar] = useState('');
  const [rowAvatars, setRowAvatars] = useState<Record<string, string>>({});
  const patch = (value: Partial<BotsModel>) => setModel(old => ({ ...old, ...value }));
  useEffect(() => { if (!m.loading && !m.error) localStorage.setItem(storageKey, JSON.stringify(m.bots)); }, [m.bots, m.loading, m.error]);
  useEffect(() => {
    if (!m.loading) return;
    const timer = setTimeout(() => setModel(old => ({ ...old, bots: old.bots.length ? old.bots : initialBots, loading: false })), 1800);
    return () => clearTimeout(timer);
  }, [m.loading]);

  const onAction = (action: BotAction, id?: string) => {
    const bot = m.bots.find(item => item.botPtid === id);
    const patchBot = (target: string, value: Partial<BotRegistryItem>) => patch({
      bots: m.bots.map(item => item.botPtid === target ? { ...item, ...value } : item),
    });
    switch (action) {
      case 'retry': patch({ loading: true, error: null }); break;
      case 'binding-reload': patch({ bindingError: null }); break;
      case 'create-open': patch({ createOpen: true }); break;
      case 'create-close': patch({ createOpen: false, name: '', avatarName: '' }); setAvatar(''); break;
      case 'create-submit': {
        if (!m.name.trim()) return;
        const base = m.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'bot';
        let publishingId = `program/${base}`, suffix = 2;
        while (m.bots.some(item => item.publishingId === publishingId)) publishingId = `program/${base}-${suffix++}`;
        const created = { botPtid: `bot-${Date.now()}`, name: m.name.trim(), state: 2, publishingId, rateLimitPerMinute: 60 };
        patch({ bots: [...m.bots, created], createOpen: false, name: '', avatarName: '',
          credential: { secret: secret(), ingressUrl: `/message-ingress/${publishingId}` } });
        if (avatar) setRowAvatars(old => ({ ...old, [created.botPtid]: avatar }));
        setAvatar(''); break;
      }
      case 'credential-close': patch({ credential: null }); break;
      case 'rotate-open': if (bot) patch({ rotatingBot: bot }); break;
      case 'rotate-close': patch({ rotatingBot: null }); break;
      case 'rotate-submit': patch({ rotatingBot: null, credential: { secret: secret(), rotated: true } }); break;
      case 'enable': case 'disable': case 'revoke':
        if (bot) patchBot(bot.botPtid, { state: action === 'enable' ? 2 : action === 'disable' ? 3 : 4 });
        break;
      case 'bind-open': if (bot) patch({ bindingBot: bot, draftAgentId: bot.agentBinding?.agentId ?? '', draftEnabled: bot.agentBinding?.enabled ?? true }); break;
      case 'bind-close': patch({ bindingBot: null }); break;
      case 'bind-save': if (m.bindingBot && m.draftAgentId) {
        patchBot(m.bindingBot.botPtid, { agentBinding: { agentId: m.draftAgentId, enabled: m.draftEnabled, version: (m.bindingBot.agentBinding?.version ?? 0) + 1 } });
        patch({ bindingBot: null });
      } break;
      case 'unbind': if (m.bindingBot) { patchBot(m.bindingBot.botPtid, { agentBinding: null }); patch({ bindingBot: null }); } break;
      default: break;
    }
  };
  return <BotsSurface model={m} locale={locale === 'zh-CN' ? 'zh' : 'en'}
    intents={{ onAction, onName: name => patch({ name }), onAgentId: draftAgentId => patch({ draftAgentId }),
      onBindingEnabled: draftEnabled => patch({ draftEnabled }) }}
    draftAvatar={<AgentAvatar name={m.name || 'Bot'} size={64} source={avatar} />}
    renderAvatar={bot => <AgentAvatar name={bot.name} size={36} source={rowAvatars[bot.botPtid]} />}
    renderAvatarPicker={bot => <FilePickButton actionId={`bot-avatar-${bot.botPtid}`} accept="image/*" density="compact"
      emphasis="secondary" className="pt-icon-button" aria-label={locale === 'zh-CN' ? '修改头像' : 'Change avatar'}
      leading={<Icon iconId="pencil-line" size={12} />} onFiles={files => {
        readAvatar(files[0], source => setRowAvatars(old => ({ ...old, [bot.botPtid]: source })));
      }} />}
    avatarPicker={<FilePickButton actionId="bots-pick-avatar" accept="image/*" density="compact"
      emphasis="secondary" aria-label={locale === 'zh-CN' ? '头像（可选）' : 'Avatar (optional)'}
      className="pt-icon-button"
      leading={<Icon iconId="pencil-line" size={14} />}
      onFiles={files => { readAvatar(files[0], setAvatar); patch({ avatarName: files[0].name }); }} />} />;
}
