import type { ReactNode } from 'react';
import { Icon, IconButton, Menu } from '@peers-touch/ui';
import { MobileScopedModuleLayout } from '@peers-touch/ui-composite';

import { useMobileI18n } from '../../app/mobileI18n';
import type { MobileMomentsPaneId } from '../../app/navigation';

interface MomentsModuleLayoutProps {
  readonly pane: MobileMomentsPaneId;
  readonly searchOpen: boolean;
  readonly query: string;
  readonly onPaneChange: (pane: MobileMomentsPaneId) => void;
  readonly onSearchOpenChange: (open: boolean) => void;
  readonly onQueryChange: (query: string) => void;
  readonly onAdd: () => void;
  readonly onOpenSearch: () => void;
  readonly onOpenGlobalSearch: () => void;
  readonly onOpenExplore: () => void;
  readonly onOpenNotifications: () => void;
  readonly children: ReactNode;
}

export function MomentsModuleLayout({
  pane, searchOpen, query, onPaneChange, onSearchOpenChange, onQueryChange, onAdd,
  onOpenSearch, onOpenGlobalSearch, onOpenExplore, onOpenNotifications, children,
}: MomentsModuleLayoutProps) {
  const { t } = useMobileI18n();
  const isFeed = pane === 'feed';
  const searchLabel = t(isFeed ? 'mobile.moments.searchPlaceholder' : 'mobile.social.circles.searchPlaceholder');

  return <MobileScopedModuleLayout
    title={t('mobile.moments.title')}
    scope={{
      label: t('mobile.moments.panes.label'), value: pane, onChange: onPaneChange,
      options: [
        { value: 'feed', label: t('mobile.moments.panes.feed'), leading: <Icon iconId="sparkles" size={13} /> },
        { value: 'circles', label: t('mobile.social.circles.title'), leading: <Icon iconId="users" size={13} /> },
      ],
    }}
    search={{
      open: searchOpen, query, label: searchLabel, placeholder: searchLabel,
      openActionId: 'moments.search.open', triggerFocusId: 'moments.search.open',
      fieldFocusId: `moments.search.${pane}`, cancelActionId: 'moments.search.cancel', cancelLabel: t('common.action.cancel'),
      onOpen: () => onSearchOpenChange(true), onQueryChange,
      onClose: () => { onQueryChange(''); onSearchOpenChange(false); },
    }}
    actions={<>
      <IconButton
        actionId={isFeed ? 'moments.compose' : 'circle.open-create'}
        data-acceptance-id={isFeed ? 'social-composer-open' : 'social-circle-create-open'}
        iconId="plus" iconSize={19} density="comfortable" emphasis="quiet"
        label={t(isFeed ? 'mobile.moments.newPost' : 'mobile.social.circles.create')} onActivate={onAdd}
      />
      <Menu placement="bottom" actions={[
        { id: 'moments.explore', label: t('mobile.moments.scope.explore'), onActivate: onOpenExplore },
        { id: 'moments.people-search', label: t('mobile.social.search.title'), onActivate: onOpenSearch },
        { id: 'moments.global-search', label: t('mobile.search.title'), onActivate: onOpenGlobalSearch },
        { id: 'moments.notifications', label: t('mobile.notifications.title'), onActivate: onOpenNotifications },
      ]}>
        <IconButton actionId="moments.more" iconId="more-horizontal" density="comfortable"
          emphasis="quiet" label={t('mobile.moments.more')} />
      </Menu>
    </>}
    children={children}
  />;
}
