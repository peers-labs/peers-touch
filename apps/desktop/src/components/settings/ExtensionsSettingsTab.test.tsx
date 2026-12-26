import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { ExtensionsSettingsTab } from './ExtensionsSettingsTab';
import { PageContextProvider, type PageContextValue } from '../../kernel/PageContext';

// PageHost supplies this in production; the installed-panel container reads
// navigation from it for its Open-applet action. SSR only renders, so a stub
// navigation is sufficient (navigateTo is only invoked on click).
const pageContextValue = {
  router: {},
  navigation: { navigateTo: vi.fn() },
} as unknown as PageContextValue;

function renderTab(): string {
  return renderToStaticMarkup(
    <UIProvider>
      <PageContextProvider value={pageContextValue}>
        <ExtensionsSettingsTab />
      </PageContextProvider>
    </UIProvider>,
  );
}

describe('ExtensionsSettingsTab prototype parity', () => {
  it('renders the entry switch and installed inventory', () => {
    const html = renderTab();
    expect(html).toContain('data-plugin-entry-toggle="true"');
    expect(html).toContain('settings.extensions.installedTitle');
  });

  it('keeps the raw EP registry out of the user-facing Extensions page', () => {
    const html = renderTab();
    expect(html).not.toContain('data-pt-extension-group=');
    expect(html).not.toContain('ep-surfaces');
    expect(html).not.toContain('ep-commands');
    expect(html).not.toContain('ep-sections');
  });
});
