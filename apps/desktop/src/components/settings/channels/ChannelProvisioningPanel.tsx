import { LarkBindingSurface } from '@peers-touch/ui-composite/channels';
import { useTranslation } from 'react-i18next';
import { useLarkBinding, type LarkBindingHost } from './useLarkBinding';

export function ChannelProvisioningPanel(props: LarkBindingHost) {
  const { i18n } = useTranslation('channels');
  const { model, intents } = useLarkBinding(props);
  return <LarkBindingSurface model={model} intents={intents}
    locale={i18n.resolvedLanguage?.startsWith('zh') ? 'zh' : 'en'} />;
}
