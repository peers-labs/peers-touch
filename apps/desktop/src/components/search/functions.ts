import type { Navigation } from '../../types/navigation';
import { captureSearchIdentity } from '../../services/search';
import { useSearchStore, type SearchFunctionNavigationObservation } from '../../store/search';

// Trusted, static navigation directory. No endpoints, arbitrary URLs or scripts.
export const SEARCH_FUNCTIONS = [
  { id: 'security', keywords: '隐私 权限 安全 privacy security permissions', titleKey: 'search.function.security', detailKey: 'search.function.securityDetail', tab: 'security' },
  { id: 'general', keywords: '通用 偏好 preferences general', titleKey: 'search.function.general', detailKey: 'search.function.generalDetail', tab: 'general' },
  { id: 'account', keywords: '身份 账号 identity account', titleKey: 'search.function.account', detailKey: 'search.function.accountDetail', tab: 'account' },
  { id: 'federation', keywords: '网络 站台 联邦 network station federation', titleKey: 'search.function.federation', detailKey: 'search.function.federationDetail', tab: 'federation' },
  { id: 'storage', keywords: '存储 空间 消息保留 storage retention', titleKey: 'search.function.storage', detailKey: 'search.function.storageDetail', tab: 'storage' },
  { id: 'agent.create', keywords: '新建 创建 助手 agent create assistant', titleKey: 'search.function.agent', detailKey: 'search.function.agentDetail', tab: null },
] as const;

export type SearchFunction = typeof SEARCH_FUNCTIONS[number];
export function openSearchFunction(item: SearchFunction, navigation: Navigation): void {
  const view = useSearchStore.getState();
  const identity = captureSearchIdentity();
  const observation: SearchFunctionNavigationObservation | null =
    identity && view.selectedKey === `function:${item.id}` && SEARCH_FUNCTIONS.includes(item)
      ? {
        sequence: (view.functionNavigationObservation?.sequence ?? 0) + 1,
        identity, rowKey: view.selectedKey,
        destination: item.tab ? { page: 'settings', tab: item.tab } : { page: 'agent' },
        outcome: 'pending',
      } : null;
  if (observation) useSearchStore.setState({ functionNavigationObservation: observation });
  const finish = (outcome: 'executed' | 'failed') => {
    if (observation && captureSearchIdentity() === identity
      && useSearchStore.getState().functionNavigationObservation === observation) {
      useSearchStore.setState({ functionNavigationObservation: { ...observation, outcome } });
    }
  };
  try {
    if (item.tab) navigation.navigateToSettings(item.tab);
    else navigation.navigateTo('agent');
    finish('executed');
  } catch (error) {
    finish('failed');
    throw error;
  }
}
