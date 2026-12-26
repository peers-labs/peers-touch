// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const captured = vi.hoisted(() => ({ props: null as null | { appletId?: string } }));

vi.mock('./AppletRuntimePage', () => ({
  AppletRuntimePage: (props: { appletId: string }) => {
    captured.props = props;
    return null;
  },
}));

import { registerAppletRuntimePage } from './AppletRuntimePage.descriptor';
import { getExactPage } from '../kernel/page';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('applet runtime descriptor page mapping', () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    captured.props = null;
    registerAppletRuntimePage();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('maps the applet page id to the runtime applet id', () => {
    const descriptor = getExactPage('applet:*');
    expect(descriptor).toBeDefined();

    const element = descriptor!.factory({
      pageId: 'applet:station.dashboard',
      descriptorId: 'applet:*',
      active: true,
    });

    act(() => root.render(element));
    expect(captured.props).toEqual({ appletId: 'station.dashboard' });
  });
});
