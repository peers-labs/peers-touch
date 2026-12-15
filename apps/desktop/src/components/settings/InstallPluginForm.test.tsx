import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import {
  formToInstallInput,
  INITIAL_INSTALL_FORM,
  InstallPluginForm,
} from './InstallPluginForm';

describe('formToInstallInput', () => {
  it('trims locator and omits empty optional fields', () => {
    const input = formToInstallInput({ ...INITIAL_INSTALL_FORM, locator: '  /tmp/p  ' });
    expect(input).toEqual({ kind: 'local', locator: '/tmp/p' });
    expect(input.reference).toBeUndefined();
    expect(input.pluginSubdir).toBeUndefined();
  });

  it('includes non-empty git reference and subdir', () => {
    const input = formToInstallInput({
      kind: 'git',
      locator: 'https://x/y.git',
      reference: ' main ',
      pluginSubdir: ' applets/p ',
      registerToStation: true,
    });
    expect(input).toEqual({
      kind: 'git',
      locator: 'https://x/y.git',
      reference: 'main',
      pluginSubdir: 'applets/p',
    });
  });
});

describe('InstallPluginForm', () => {
  it('renders the source fields, register opt-in and submit', () => {
    const html = renderToStaticMarkup(<InstallPluginForm api={{} as never} onInstalled={vi.fn()} />);
    expect(html).toContain('data-pt-install-form');
    expect(html).toContain('data-pt-install-kind');
    expect(html).toContain('data-pt-install-locator');
    expect(html).toContain('data-pt-install-register');
    expect(html).toContain('data-pt-install-submit');
    expect(html).toContain('settings.extensions.installTitle');
  });

  it('hides the git reference field for a local source', () => {
    const html = renderToStaticMarkup(<InstallPluginForm api={{} as never} />);
    expect(html).not.toContain('data-pt-install-reference');
  });
});
