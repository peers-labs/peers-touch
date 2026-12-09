import { describe, expect, it } from 'vitest';
import { scheduledToolPresentation } from './scheduledWakePresentation';

describe('original scheduling action preview', () => {
  it('identifies cancellation without fabricating create defaults', () => {
    const preview = scheduledToolPresentation('{"job_id":"job-1","expected_revision":2}', 'zh', 'scheduled_job_cancel');
    expect(preview).toMatchObject({ action: 'cancel', name: 'job-1', timezone: '', prompt: '' });
    expect(preview?.conversation).toBeUndefined();
    expect(preview?.schedule).toBeUndefined();
  });

  it('keeps creation attached to the current conversation by default', () => {
    expect(scheduledToolPresentation('{"name":"Follow up","prompt":"Continue"}', 'en', 'scheduled_job_create'))
      .toMatchObject({ action: 'create', name: 'Follow up', prompt: 'Continue', timezone: 'UTC', conversation: 'Current conversation' });
  });

  it('retains an explicitly selected conversation', () => {
    expect(scheduledToolPresentation('{"target_conversation_id":"conversation-1"}', 'en', 'scheduled_job_create')?.conversation)
      .toBe('conversation-1');
  });

  it('identifies update and immediate trigger as separate operations', () => {
    for (const action of ['update', 'trigger'] as const) {
      expect(scheduledToolPresentation('{"job_id":"job-1"}', 'en', `scheduled_job_${action}`))
        .toMatchObject({ action, name: 'job-1' });
    }
  });

  it('never presents a read-only list as a scheduling write', () => {
    expect(scheduledToolPresentation('{}', 'en', 'scheduled_job_list')).toBeNull();
  });

  it('rejects malformed and non-object arguments', () => {
    for (const args of ['broken', 'null', '[]']) {
      expect(scheduledToolPresentation(args, 'en', 'scheduled_job_create')).toBeNull();
    }
  });
});
