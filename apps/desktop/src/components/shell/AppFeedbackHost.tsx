import { FeedbackHost, type FeedbackChannel } from '@peers-touch/ui';

export function AppFeedbackHost({ channel }: { channel: FeedbackChannel }) {
  return <FeedbackHost channel={channel} />;
}
