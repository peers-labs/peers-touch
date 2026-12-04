import { ProfileCoverSurface, type ProfileCoverSurfaceProps } from '@peers-touch/ui-composite/profile';

/** AccountTab owns file selection, progress events and authoritative commit. */
export function HeaderCoverPresentation({
  src, uploading, pendingUrl, progress, editLabel, progressLabel, onUpload,
}: ProfileCoverSurfaceProps) {
  return <ProfileCoverSurface src={src} uploading={uploading} pendingUrl={pendingUrl}
    progress={progress} editLabel={editLabel} progressLabel={progressLabel} onUpload={onUpload} />;
}
