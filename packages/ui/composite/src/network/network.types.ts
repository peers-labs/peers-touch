/** Allowlisted read model. No registry, credentials or command callbacks. */
export interface NetworkRead<T> {
  initialized: boolean;
  error: string | null;
  value: T | null;
}

export interface NetworkRoute {
  kind: 'direct' | 'relay';
  origin: string;
  lastVerifiedAt: string | null;
  lastSuccessAt: string | null;
}

export interface NetworkStation {
  peerId: string;
  name: string;
  bindingPhase: string;
  bindingError: string | null;
  route: NetworkRoute | null;
}

export interface NetworkFederation {
  id: string;
  name: string;
  status: string;
}

export interface NetworkModel {
  scopeKey: string;
  station: NetworkRead<NetworkStation>;
  realtime: 'connected' | 'disconnected' | 'unknown';
  federations: NetworkRead<readonly NetworkFederation[]>;
}

export interface NetworkSurfaceProps {
  model: NetworkModel;
  locale: string;
}
