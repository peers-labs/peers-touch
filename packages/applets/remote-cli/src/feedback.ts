import { createFeedbackChannel, type FeedbackChannel } from '@peers-touch/ui';

/** One applet window owns one feedback channel; Page mounts FeedbackHost. */
export const feedbackChannel: FeedbackChannel = createFeedbackChannel();

export function notifySuccess(message: string): void {
  feedbackChannel.notify({ message, tone: 'success' });
}

export function notifyError(message: string): void {
  feedbackChannel.notify({ message, tone: 'danger' });
}

export function notifyWarning(message: string): void {
  feedbackChannel.notify({ message, tone: 'warning' });
}

export function notifyInfo(message: string): void {
  feedbackChannel.notify({ message, tone: 'info' });
}
