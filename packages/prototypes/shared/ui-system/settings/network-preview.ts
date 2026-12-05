import type { NetworkModel } from '@peers-touch/ui-composite/network';

/** Prototype data is never imported by the shared presentation or Desktop. */
export function networkPreview(demo: string): NetworkModel {
  const model: NetworkModel = {
    scopeKey: 'preview-account:preview-station',
    station: {
      initialized: true, error: null,
      value: {
        peerId: '12D3KooWPreviewStation4vL7xPa3S9r8yQ2mF5dW6nB1cH0kT',
        name: '松林 Station', bindingPhase: 'bound', bindingError: null,
        route: {
          kind: demo === 'relay' ? 'relay' : 'direct',
          origin: demo === 'relay' ? 'https://relay.peers.example' : 'https://station.peers.example',
          lastVerifiedAt: '2026-12-04T10:20:00Z', lastSuccessAt: '2026-12-04T10:22:00Z',
        },
      },
    },
    realtime: 'connected',
    federations: {
      initialized: true, error: null,
      value: [
        { id: 'federation-preview-peers-community', name: 'Peers 社区', status: 'active' },
        { id: 'federation-preview-home-network', name: '家庭网络', status: 'active' },
      ],
    },
  };
  if (demo === 'loading' || demo === 'scope-change') {
    model.station = { initialized: false, error: null, value: null };
    model.federations = { initialized: false, error: null, value: null };
    model.realtime = 'unknown';
    if (demo === 'scope-change') model.scopeKey = 'preview-account-b:preview-station-b';
  } else if (demo === 'error') {
    model.federations = { initialized: false, error: 'Station 暂时无法返回联邦列表。', value: null };
  } else if (demo === 'station-error') {
    model.station = { initialized: false, error: '无法读取本机的 Station 绑定信息。', value: null };
    model.realtime = 'unknown';
  } else if (demo === 'empty') {
    model.federations.value = [];
  } else if (demo === 'unbound') {
    model.station.value = null;
    model.federations.value = [];
    model.realtime = 'unknown';
  } else if (demo === 'offline') {
    model.realtime = 'disconnected';
  } else if (demo === 'stale') {
    model.station.error = 'Station 绑定信息尚未更新。';
    model.federations.error = 'Station 暂时无法返回联邦列表。';
  } else if (demo === 'long') {
    model.station.value!.name = '松林社区共享 Station · 上海与杭州的家人和朋友';
    model.station.value!.peerId = '12D3KooW' + 'VeryLongStationIdentity'.repeat(5);
    model.federations.value = [
      { id: 'federation-' + 'long-readable-identity-'.repeat(6), name: '家人、朋友与社区共同维护的跨站点联邦网络', status: 'active' },
      { id: 'federation-long-community', name: 'Peers Community Federation for Friends and Family', status: 'active' },
    ];
  }
  return model;
}
