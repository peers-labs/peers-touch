import type { CompositeTranslate } from '../i18n';
import type { FeedbackChannel } from '@peers-touch/ui';

export type AuthProvider = 'google' | 'github';
export type AuthView = 'accounts' | 'signin' | 'pin' | 'relink-pin' | 'set-pin' | 'invite' | 'stations'
  | 'station-add' | 'station-preview' | 'station-added' | 'register' | 'reset'
  | 'approval' | 'done' | 'registry';
export type AuthPhase = 'idle' | 'opening' | 'waiting' | 'initializing' | 'success' | 'error';
export type AuthField = 'email' | 'password' | 'name' | 'pin' | 'confirmPin' | 'address' | 'inviteCode';
export type AuthAction = 'back' | 'other-account' | 'quick' | 'email' | 'register' | 'reset'
  | 'submit' | 'cancel' | 'stations' | 'add-station' | 'check-station' | 'use-station'
  | 'edit-station' | 'add-confirm' | 'station-continue' | 'forgot-pin' | 'approval'
  | 'enter-app' | 'toggle-language' | 'skip-pin' | 'remove-station' | 'retry-providers';
export interface AuthStationSuggestion {
  id: string;
  name: string;
  address: string;
  unavailableReason?: string;
}
export interface AuthAccount {
  id: string;
  name: string;
  handle: string;
  stationId?: string;
  provider: AuthProvider | 'email';
  hasPin: boolean;
  expired?: boolean;
  avatarUrl?: string;
}
export interface AuthStation {
  id: string;
  name: string;
  address: string;
  online: boolean;
  routeId?: string;
}
export interface AuthSurfaceModel {
  view: AuthView;
  signinMode: 'quick' | 'email';
  accounts: readonly AuthAccount[];
  stations: readonly AuthStation[];
  account?: AuthAccount;
  station?: AuthStation;
  stationCandidate?: AuthStation;
  stationSuggestions?: readonly AuthStationSuggestion[];
  firstStation: boolean;
  reauth: boolean;
  drafts: Record<AuthField, string>;
  oauth: { provider?: AuthProvider; phase: AuthPhase };
  pending: boolean;
  notice?: { key: string; tone: 'error' | 'success' | 'neutral'; detail?: string };
  focus?: { target: string; sequence: number };
  language: 'zh' | 'en';
  nativeChrome?: boolean;
  canGoBack?: boolean;
  canSkipPin?: boolean;
  capabilities?: { register: boolean; reset: boolean; approval: boolean };
  unavailableProviders?: readonly AuthProvider[];
  providerLoad?: { pending: boolean; error?: string };
  approvalCode?: string;
  approvalBusy?: boolean;
  heading?: { title: string; description: string };
  invite?: { title: string; description: string; placeholder: string };
}
export interface AuthSurfaceIntents {
  onAction: (action: AuthAction) => void;
  onField: (field: AuthField, value: string) => void;
  onAccount: (id: string) => void;
  onStation: (id: string, routeId?: string) => void;
  onStationSuggestion?: (id: string) => void;
  onProvider: (provider: AuthProvider) => void;
}
export interface AuthSurfaceProps {
  model: AuthSurfaceModel;
  intents: AuthSurfaceIntents;
  t: CompositeTranslate;
  brand: { logoSrc: string; name: string };
  /** The containing window owns the channel and its one FeedbackHost. */
  feedback?: FeedbackChannel;
}
