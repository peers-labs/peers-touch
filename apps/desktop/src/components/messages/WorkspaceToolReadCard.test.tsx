// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createInstance } from 'i18next';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import type { ToolCallInfo } from '../../store/chat';
import enChat from '../../../../../packages/locales/en/chat.json';
import enErrors from '../../../../../packages/locales/en/errors.json';
import zhChat from '../../../../../packages/locales/zh-CN/chat.json';
import zhErrors from '../../../../../packages/locales/zh-CN/errors.json';

const fixture = vi.hoisted(() => ({ open: vi.fn(), openTool: vi.fn() }));
vi.mock('../../store/workspaceFs', () => ({
  useWorkspaceFsStore: { getState: () => ({ openToolLocation: fixture.open }) },
}));
vi.mock('../../store/workbenchTabs', () => ({
  useWorkbenchTabsStore: { getState: () => ({ openTool: fixture.openTool }) },
}));
vi.mock('../../i18n', async () => ({ default: createInstance() }));
vi.mock('react-i18next', async () => {
  const { default: i18n } = await import('../../i18n');
  return { useTranslation: () => ({ t: (key: string) => i18n.t(key, { ns: 'chat' }) }) };
});

import i18n from '../../i18n';
import { RustCommandException } from '../../services/desktop_api';
import { WorkspaceToolReadCard } from './WorkspaceToolReadCard';

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(async () => {
  vi.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal('matchMedia', () => ({
    matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  const resources = {
    en: { chat: enChat, errors: enErrors },
    'zh-CN': { chat: zhChat, errors: zhErrors },
  };
  await i18n.init({ resources, lng: 'en', fallbackLng: 'en', keySeparator: false });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it.each(['en', 'zh-CN'])('shows the precise location failure and recovers in %s', async language => {
  await i18n.changeLanguage(language);
  const tool = { id: 'original-read', name: 'local_file_read' } as ToolCallInfo;
  await act(() => root.render(
    <UIProvider>
      <WorkspaceToolReadCard tool={tool} presentation={{
        kind: 'read', path: 'workspace/brief.md', content: 'original receipt', missing: false,
        bytesRead: 16, truncated: false, error: '',
      }} />
    </UIProvider>,
  ));
  const open = async () => {
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-pt-tool-open-location]')!.click();
    });
  };
  fixture.open.mockRejectedValueOnce(new RustCommandException('agent_workspace_fs_read', {
    code: 'NOT_FOUND', message: 'agent.workspacePathNotFound',
  }));
  await open();
  expect(container.textContent).toContain(i18n.t('error.agent.workspacePathNotFound', { ns: 'errors' }));
  expect(container.textContent).not.toContain('agent.workspacePathNotFound');
  expect(fixture.openTool).not.toHaveBeenCalled();

  fixture.open.mockRejectedValueOnce(new Error('chat.message.toolCall.workspace.outsideRoot'));
  await open();
  expect(container.textContent).toContain(i18n.t('chat.message.toolCall.workspace.outsideRoot', { ns: 'chat' }));
  expect(container.textContent).not.toContain(i18n.t('error.agent.workspacePathNotFound', { ns: 'errors' }));
  expect(fixture.openTool).not.toHaveBeenCalled();

  fixture.open.mockResolvedValueOnce(undefined);
  await open();
  expect(fixture.open).toHaveBeenLastCalledWith('original-read', 'workspace/brief.md', 'file');
  expect(fixture.openTool).toHaveBeenCalledExactlyOnceWith('file');
  expect(container.textContent).toContain('original receipt');
  expect(container.querySelector('[role="alert"]')).toBeNull();
});
