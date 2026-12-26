import type { MobileDetailRoute } from '../../app/navigation';
import { CirclesDetailHeader, SocialCirclesContent } from './SocialCirclesContent';

interface SocialCirclesPageProps {
  readonly onBack: () => void;
  readonly onOpenCircle: (route: Extract<MobileDetailRoute, { routeId: 'detail:social-circle' }>) => void;
}

/** An incoming Circle-list route consumes the same runtime-owned primary pane. */
export function SocialCirclesPage({ onBack, onOpenCircle }: SocialCirclesPageProps) {
  return <SocialCirclesContent query="" onOpenCircle={onOpenCircle}
    renderLayout={(onCreate, content) => (
      <div className="page-container moments-page" data-acceptance-id="social-circles-page"
        data-product-surface="moments.circles" data-moments-pane="circles">
        <CirclesDetailHeader onBack={onBack} onCreate={onCreate} />
        {content}
      </div>
    )} />;
}
