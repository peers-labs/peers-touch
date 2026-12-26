import { useTranslation } from 'react-i18next';
import { geometry, ResizeHandle, drawerPolicy, type DrawerAssemblyController } from '@peers-touch/ui';
import { WindowDragRegion } from '../shell/WindowDragRegion';

/** Native hit-test adapter; the shared ResizeHandle owns gesture, cancellation and stops. */
export function ChatRailResizer({ assembly }: { assembly: DrawerAssemblyController }) {
  const { t } = useTranslation('chat');
  return (
    <WindowDragRegion mode="none">
      <ResizeHandle
        controller={{
          value: assembly.pose.visibleCatalog,
          min: assembly.pose.catalogResizeMin,
          max: assembly.pose.catalogResizeMax,
          interactive: assembly.pose.catalogInteractive,
          dragging: assembly.dragging,
          begin: assembly.beginDrag,
          move: assembly.moveDrag,
          end: cancelled => { if (cancelled) assembly.cancelDrag(); else assembly.finishDrag(); },
          commitBoundary: (next, direction) => assembly.setCatalogBoundary(next, direction),
          reset: () => assembly.setCatalog(drawerPolicy.catalog.default),
        }}
        label={t('chat.rail.resize')}
        hitWidth={geometry.chatRail.resizeHitWidth}
        trackValue={assembly.pose.visibleCatalog}
        trackContainerSize={assembly.pose.width}
        className="sc-chat-rail-resizer"
        lineClassName="sc-chat-rail-resizer__line"
      />
    </WindowDragRegion>
  );
}
