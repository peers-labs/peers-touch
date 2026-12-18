// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Segmented, UIProvider } from '@peers-touch/ui';
import { ChatContactsTabLabel } from './ChatSessionList';

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ChatContactsTabLabel D20 pending badge', () => {
  it('renders the count pill with testid, data attribute and i18n label only above zero', () => {
    const html = renderToStaticMarkup(
      <UIProvider>
        <ChatContactsTabLabel
          label="People"
          pendingCount={3}
          badgeLabel="3 pending incoming friend request(s)"
        />
      </UIProvider>,
    );

    expect(html).toContain('data-testid="chat-contacts-pending-badge"');
    expect(html).toContain('data-pending-requests="3"');
    expect(html).toContain('aria-label="3 pending incoming friend request(s)"');
    expect(html).toContain('>3<');
    expect(html).toContain('People');
  });

  it('caps the displayed count at 99+ while keeping the real count attribute', () => {
    const html = renderToStaticMarkup(
      <ChatContactsTabLabel
        label="People"
        pendingCount={120}
        badgeLabel="120 pending incoming friend request(s)"
      />,
    );

    expect(html).toContain('data-pending-requests="120"');
    expect(html).toContain('>99+<');
  });

  it('renders no badge at zero so the segment stays a plain label', () => {
    const html = renderToStaticMarkup(
      <ChatContactsTabLabel label="People" pendingCount={0} badgeLabel="0 pending" />,
    );

    expect(html).not.toContain('chat-contacts-pending-badge');
    expect(html).not.toContain('pt-badge-count');
    expect(html).toBe('People');
  });
});

describe('Contacts segment entry (D20)', () => {
  it('keeps the Contacts tab clickable and reports the tab change with the badge mounted', () => {
    const onValueChange = vi.fn();
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);

    act(() => {
      root.render(
        <UIProvider>
          <Segmented<'chats' | 'contacts'>
            value="chats"
            onValueChange={onValueChange}
            options={[
              { value: 'chats', label: 'Messages' },
              {
                value: 'contacts',
                label: (
                  <ChatContactsTabLabel
                    label="People"
                    pendingCount={2}
                    badgeLabel="2 pending incoming friend request(s)"
                  />
                ),
                attributes: { 'aria-label': 'People, 2 pending friend request(s)' },
              },
            ]}
          />
        </UIProvider>,
      );
    });

    const contactsButton = container.querySelector<HTMLButtonElement>(
      '[data-action-id="segment.contacts"]',
    );
    expect(contactsButton).not.toBeNull();
    expect(contactsButton?.getAttribute('aria-label')).toBe(
      'People, 2 pending friend request(s)',
    );
    expect(contactsButton?.querySelector('[data-testid="chat-contacts-pending-badge"]')).not.toBeNull();

    act(() => {
      contactsButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onValueChange).toHaveBeenCalledWith('contacts');

    act(() => root.unmount());
    container.remove();
  });
});
