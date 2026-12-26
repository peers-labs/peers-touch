import { FilePicker, IconButton, Spin } from '@peers-touch/ui';
import { EmptyProfileCover } from '../identity/profile-cover';
import { OptimisticImageLayer, usePrefersReducedMotion } from './profile-image';
import './profile-cover.css';

export interface ProfileCoverSurfaceProps {
  src?: string;
  uploading?: boolean;
  pendingUrl?: string;
  progress?: number;
  editLabel: string;
  progressLabel: string;
  onUpload?: () => void;
  onFiles?: (files: readonly File[]) => void;
}

/** Empty, uploading and committed covers share one inset and clipping frame. */
export function ProfileCoverSurface({
  src, uploading = false, pendingUrl, progress = 0, editLabel, progressLabel, onUpload, onFiles,
}: ProfileCoverSurfaceProps) {
  const reducedMotion = usePrefersReducedMotion();
  const percent = Math.round(Math.max(0, Math.min(1, progress)) * 100);
  return (
    <div className="ptc-profile-cover sc-account-banner sk-banner"
      data-has-image={src || pendingUrl ? 'true' : 'false'}
      data-uploading={uploading ? 'true' : undefined}>
      <div className="ptc-profile-cover-frame sc-account-banner__surface">
        {src ? <img src={src} alt="" aria-hidden className="ptc-profile-cover-image sc-account-banner__image" />
          : !pendingUrl && <EmptyProfileCover />}
        {pendingUrl && <OptimisticImageLayer
          url={pendingUrl} progress={progress} radius={0} reducedMotion={reducedMotion} />}
        <span className="ptc-profile-cover-action sc-account-banner__action sk-banner-action">
          {uploading ? <span aria-busy="true"><Spin active size="small" /></span>
            : onFiles ? <FilePicker iconOnly iconId="edit" accept="image/*"
              label={editLabel} onFiles={onFiles} />
            : <IconButton
            actionId="account.header-change" iconId="edit" iconSize={15}
            density="compact" emphasis="quiet" label={editLabel}
            data-pt-account-header-edit onActivate={onUpload} />}
        </span>
        {uploading && reducedMotion && <div role="progressbar" aria-label={progressLabel}
          aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}
          className="ptc-profile-cover-progress">
          <div className="ptc-profile-cover-progress-fill" style={{ width: `${percent}%` }} />
        </div>}
      </div>
      {uploading && <span role="status" aria-live="polite" className="pt-sr-only">{progressLabel}</span>}
    </div>
  );
}
