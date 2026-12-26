import { createFeedbackChannel, type FeedbackChannel } from '@peers-touch/ui';

/** One applet window owns one feedback channel; the page root mounts FeedbackHost. */
export const feedbackChannel: FeedbackChannel = createFeedbackChannel();

export function notifySuccess(message: string): void {
  feedbackChannel.notify({ message, tone: 'success' });
}

export function notifyError(message: string): void {
  feedbackChannel.notify({ message, tone: 'danger' });
}
