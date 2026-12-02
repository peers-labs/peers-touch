import { readFileSync } from 'node:fs';
import { createInstance } from 'i18next';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./index', async () => ({ default: createInstance() }));

import i18n from './index';
import { resolveError } from './error-resolver';
import { mapErrorToPresentation } from '../services/errorPresenter';
import { RustCommandException } from '../services/desktop_api';

const catalogs = Object.fromEntries(['en', 'zh-CN'].map(language => [
  language,
  { errors: JSON.parse(readFileSync(
    new URL(`../../../../packages/locales/${language}/errors.json`, import.meta.url), 'utf8',
  )) },
]));

beforeEach(async () => {
  await i18n.init({
    resources: catalogs, lng: 'en', fallbackLng: 'en', keySeparator: false,
    interpolation: { escapeValue: false },
  });
});

describe('typed Rust error presentation', () => {
  it.each(['en', 'zh-CN'])('resolves a missing current workspace file in %s', async language => {
    await i18n.changeLanguage(language);
    const error = new RustCommandException('agent_workspace_fs_read', {
      code: 'NOT_FOUND', message: 'agent.workspacePathNotFound',
    });
    const expected = language === 'en'
      ? 'This file no longer exists in the current workspace. Restore it before opening this location.'
      : '此文件已不在当前工作目录中。恢复文件后再打开此位置。';
    expect(mapErrorToPresentation(error)).toMatchObject({
      code: 'NOT_FOUND', message: expected, debugMessage: 'agent.workspacePathNotFound',
    });
    expect(error.message).toBe('agent.workspacePathNotFound');
  });

  it('keeps known protocol codes and unknown fallback reasons', () => {
    expect(resolveError(20001, 'agent.workspacePathNotFound')).toBe('Unauthorized, please login again');
    expect(resolveError('NOT_FOUND', 'underlying diagnostic')).toBe('An error occurred: underlying diagnostic');
  });

  it('accepts the original Rust semantic key without adding another error prefix', () => {
    for (const key of ['agent.workspacePathNotFound', 'error.agent.workspacePathNotFound']) {
      expect(resolveError(key)).toBe(catalogs.en.errors['error.agent.workspacePathNotFound']);
    }
  });
});
