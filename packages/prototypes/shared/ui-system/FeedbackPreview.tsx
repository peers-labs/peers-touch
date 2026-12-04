import { FeedbackHost, useOverlayHost, type FeedbackChannel } from '@peers-touch/ui';

export function FeedbackPreview({ channel }: { channel: FeedbackChannel }) {
  const overlayHost = useOverlayHost();
  return <FeedbackHost channel={channel} portalTarget={overlayHost.element} />;
}
