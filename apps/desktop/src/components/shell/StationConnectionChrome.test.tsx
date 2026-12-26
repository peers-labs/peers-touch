// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const connection = vi.hoisted(() => ({
  state: {
    controlPlane: 'unknown' as 'unknown' | 'reachable' | 'unreachable',
    loading: false,
    activeStationName: '',
    activeRoute: null as { origin: string } | null,
    realtimeKnown: false,
    realtimeConnected: false,
  },
  refresh: vi.fn(async () => undefined),
}));

const session = vi.hoisted(() => ({ stationPeerId: 'ptid:station' }));

vi.mock('../../store/stationConnection', () => ({
  useStationConnectionStore: ((selector: (s: typeof connection.state) => unknown) =>
    selector(connection.state)) as unknown as {
    (selector: (s: typeof connection.state) => unknown): unknown;
    getState: () => typeof connection.state;
  },
}));

vi.mock('../../store/session', () => ({
  useSessionStore: (selector: (s: { stationPeerId: string }) => unknown) =>
    selector({ stationPeerId: session.stationPeerId }),
}));

import {
  RealtimeReconnectPillView,
  StationConnectionChrome,
  StationDownGateView,
} from './StationConnectionChrome';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('StationDownGateView', () => {
  it('renders station identity and wires retry / browse-cache actions', () => {
    const onRetry = vi.fn();
    const onBrowse = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(
        <StationDownGateView
          stationName="corpstable-app"
          endpoint="http://10.0.0.1:18680"
          attempts={3}
          retrying={false}
          onRetry={onRetry}
          onBrowseCached={onBrowse}
        />,
      );
    });

    expect(container.textContent).toContain('corpstable-app');
    expect(container.textContent).toContain('http://10.0.0.1:18680');
    expect(container.textContent).toContain('common.stationGate.attempts');
    expect(container.querySelector('.stgate-veil')).not.toBeNull();

    const buttons = container.querySelectorAll('button');
    act(() => { (buttons[0] as HTMLButtonElement).click(); });
    expect(onRetry).toHaveBeenCalledTimes(1);
    act(() => { (buttons[1] as HTMLButtonElement).click(); });
    expect(onBrowse).toHaveBeenCalledTimes(1);

    act(() => root.unmount());
    container.remove();
  });

  it('shows the reconnecting state on the primary action', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(
        <StationDownGateView
          stationName=""
          endpoint=""
          attempts={0}
          retrying
          onRetry={() => undefined}
          onBrowseCached={() => undefined}
        />,
      );
    });
    expect(container.textContent).toContain('common.stationGate.reconnecting');
    expect(container.querySelector('.stgate-spin')).not.toBeNull();
    act(() => root.unmount());
    container.remove();
  });
});

describe('RealtimeReconnectPillView', () => {
  it('renders the pill and retries', () => {
    const onRetry = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(<RealtimeReconnectPillView retrying={false} onRetry={onRetry} />);
    });
    expect(container.querySelector('.stpill')).not.toBeNull();
    act(() => { (container.querySelector('.stpill-retry') as HTMLButtonElement).click(); });
    expect(onRetry).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
    container.remove();
  });
});

describe('StationConnectionChrome host policy', () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    connection.refresh.mockClear();
    connection.state.controlPlane = 'unknown';
    connection.state.loading = false;
    connection.state.activeStationName = 'corpstable-app';
    connection.state.activeRoute = { origin: 'http://10.0.0.1:18680' };
    connection.state.realtimeKnown = false;
    connection.state.realtimeConnected = false;
    session.stationPeerId = 'ptid:station';
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('shows nothing while control plane is unknown', () => {
    act(() => root.render(<StationConnectionChrome />));
    expect(container.querySelector('.stgate-veil')).toBeNull();
    expect(container.querySelector('.stpill')).toBeNull();
  });

  it('shows the blocking gate when the control plane is unreachable and bound', () => {
    connection.state.controlPlane = 'unreachable';
    act(() => root.render(<StationConnectionChrome />));
    expect(container.querySelector('.stgate-veil')).not.toBeNull();
    expect(container.textContent).toContain('common.stationGate.title');
  });

  it('does not show the gate without a station binding', () => {
    connection.state.controlPlane = 'unreachable';
    session.stationPeerId = '';
    connection.state.activeStationName = '';
    connection.state.activeRoute = null;
    act(() => root.render(<StationConnectionChrome />));
    expect(container.querySelector('.stgate-veil')).toBeNull();
  });

  it('lets the user dismiss the gate to browse cached content', () => {
    connection.state.controlPlane = 'unreachable';
    act(() => root.render(<StationConnectionChrome />));
    const browse = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('common.stationGate.browseCache'),
    ) as HTMLButtonElement;
    act(() => browse.click());
    expect(container.querySelector('.stgate-veil')).toBeNull();
  });

  it('shows only the slim pill for a dropped realtime channel when reachable', () => {
    connection.state.controlPlane = 'reachable';
    connection.state.realtimeKnown = true;
    connection.state.realtimeConnected = false;
    act(() => root.render(<StationConnectionChrome />));
    expect(container.querySelector('.stpill')).not.toBeNull();
    expect(container.querySelector('.stgate-veil')).toBeNull();
  });

  it('shows nothing when the realtime channel is connected', () => {
    connection.state.controlPlane = 'reachable';
    connection.state.realtimeKnown = true;
    connection.state.realtimeConnected = true;
    act(() => root.render(<StationConnectionChrome />));
    expect(container.querySelector('.stpill')).toBeNull();
  });
});
