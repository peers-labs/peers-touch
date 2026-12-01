// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { create } from '@bufbuild/protobuf';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createInstance, type i18n } from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { UIProvider } from '@peers-touch/ui';
import chatZh from '../../../../../packages/locales/zh-CN/chat.json';
import agentZh from '../../../../../packages/locales/zh-CN/agent.json';
import { ToolArtifactRole, ToolArtifactSourceSchema } from '../../gen/proto/domain/agent/agent_pb';
import type { ChatFileArtifact } from '../../store/chatArtifacts';
import { ToolSnapshotFeedback } from './ToolSnapshotFeedback';

const fixture = vi.hoisted(() => ({
  artifacts: [] as ChatFileArtifact[],
  preview: {
    text: 'first\noriginal selected line\nlast',
    mimeType: 'text/plain',
    loading: false,
  } as {
    text: string; mimeType: string; loading: boolean;
    byteOffset?: number; nextByteOffset?: number | null; totalSize?: number; pageOffsets?: number[];
  },
  read: vi.fn(),
  stage: vi.fn(),
}));

vi.mock('../../store/chatArtifacts', () => ({
  useChatArtifactStore: Object.assign(
    (select: (state: object) => unknown) => select({
      byConversationId: { topic: fixture.artifacts },
      previews: { after: fixture.preview },
    }),
    { getState: () => ({ preview: fixture.read }) },
  ),
}));
vi.mock('../../store/chat', () => ({
  useChatStore: { getState: () => ({ stageArtifactSelection: fixture.stage }) },
}));

let host: HTMLDivElement;
let root: Root;
let artifact: ChatFileArtifact;
let translations: i18n;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({
    matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  fixture.read.mockReset().mockResolvedValue(undefined);
  fixture.stage.mockReset().mockResolvedValue(undefined);
  fixture.preview = { text: 'first\noriginal selected line\nlast', mimeType: 'text/plain', loading: false };
  artifact = {
    id: 'after', conversationId: 'topic', turnId: 'turn', agentId: 'agent',
    toolCallId: 'call', name: 'a.rs', size: 33, sha256: 'original',
    kind: 'file', mimeType: 'text/plain', beforeSha256: '', unifiedDiff: '', diffTruncated: false,
    clientLocalRef: 'after', clientDeviceId: 'device', stationObjectRef: 'oss:after',
    localAvailable: true, createdAt: 1,
    toolSource: create(ToolArtifactSourceSchema, {
      conversationId: 'topic', turnId: 'turn', toolCallId: 'call', attemptId: 'attempt',
      requestId: 'request', deviceId: 'device', capabilitySessionId: 'session',
      fencingToken: 7n, role: ToolArtifactRole.AFTER,
    }),
  };
  fixture.artifacts = [artifact];
  translations = createInstance();
  await translations.use(initReactI18next).init({
    resources: { 'zh-CN': { chat: chatZh, agent: agentZh } },
    lng: 'zh-CN', fallbackLng: 'zh-CN', defaultNS: 'common',
    keySeparator: false, interpolation: { escapeValue: false },
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  window.getSelection()?.removeAllRanges();
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function selectSecondSourceLine() {
  const rows = host.querySelector('pre code')?.children;
  expect(rows?.length).toBe(3);
  const range = document.createRange();
  range.selectNodeContents(rows![1]);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  await act(async () => {
    rows![1].dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
}

async function renderFeedback() {
  await act(async () => root.render(
    <I18nextProvider i18n={translations}>
      <UIProvider><ToolSnapshotFeedback artifact={artifact} /></UIProvider>
    </I18nextProvider>,
  ));
}

it('stages the selected full-document source line through the original feedback action', async () => {
  await renderFeedback();
  await act(async () => host.querySelector<HTMLButtonElement>('[data-action-id="segment.source"]')!.click());
  await selectSecondSourceLine();
  expect([...host.querySelectorAll<HTMLInputElement>('input[type="number"]')].map(field => field.value))
    .toEqual(['2', '2']);
  await act(async () => host.querySelector<HTMLButtonElement>('[data-action-id="artifact.snapshot.feedback"]')!.click());
  expect(fixture.stage).toHaveBeenCalledExactlyOnceWith(artifact, { startLine: 2, endLine: 2 }, '', undefined);
});

it('keeps a partial byte page from supplying misleading full-document line coordinates', async () => {
  fixture.preview = {
    ...fixture.preview, byteOffset: 65_536, nextByteOffset: 65_569,
    totalSize: 100_000, pageOffsets: [0, 65_536],
  };
  await renderFeedback();
  await selectSecondSourceLine();
  expect([...host.querySelectorAll<HTMLInputElement>('input[type="number"]')].map(field => field.value))
    .toEqual(['1', '1']);
  expect(fixture.stage).not.toHaveBeenCalled();
});

it('shows the real Agent error translation when staging a snapshot attachment fails', async () => {
  fixture.stage.mockRejectedValue(new Error('agent.errors.attachmentRejected'));
  await renderFeedback();
  await act(async () => host.querySelector<HTMLButtonElement>('[data-action-id="artifact.snapshot.feedback"]')!.click());
  expect(host.textContent).toContain(agentZh['agent.errors.attachmentRejected']);
  expect(host.textContent).not.toContain('agent.errors.attachmentRejected');
  expect(host.textContent).toContain(chatZh['chat.input.attachSelectedLines']);
});

it('preserves a readable server reason that has no translation key', async () => {
  fixture.stage.mockRejectedValue(new Error('The snapshot object has expired.'));
  await renderFeedback();
  await act(async () => host.querySelector<HTMLButtonElement>('[data-action-id="artifact.snapshot.feedback"]')!.click());
  expect(host.textContent).toContain('The snapshot object has expired.');
});
