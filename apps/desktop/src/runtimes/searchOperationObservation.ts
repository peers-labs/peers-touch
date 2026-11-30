/** Read-only provenance of the original actions and calls; never dispatches. */
import { captureSearchIdentity } from '../services/search';
import {
  useSearchStore, type SearchActionObservation, type SearchRecordedIntent, type SearchReadOperation,
} from '../store/search';

let sequence = 0;
const MAX_CALLS = 32;
const MAX_ACTIONS = 64;

function current(id: number | undefined): SearchActionObservation | null {
  const observation = useSearchStore.getState().actionObservation;
  return id !== undefined && observation?.sequence === id
    && observation.identity === captureSearchIdentity() && observation.outcome === 'pending'
    ? observation : null;
}

export function beginSearchAction(intent: SearchRecordedIntent): number {
  const view = useSearchStore.getState();
  const id = ++sequence;
  const prior = view.actionObservation;
  const history = prior ? [...view.actionHistory, {
    ...prior, outcome: prior.outcome === 'pending' ? 'cancelled' as const : prior.outcome,
  }] : view.actionHistory;
  const removed = history.slice(0, Math.max(0, history.length - MAX_ACTIONS));
  useSearchStore.setState({
    actionHistory: history.slice(-MAX_ACTIONS),
    actionHistoryFloor: removed[removed.length - 1]?.sequence ?? view.actionHistoryFloor,
    actionObservation: {
      sequence: id, identity: captureSearchIdentity(), intent: structuredClone(intent),
      query: view.query.trim(), mode: view.mode, filter: view.contentFilter,
      outcome: 'pending', errorKey: null, truncated: false, calls: [],
    },
  });
  return id;
}

export function observeSearchCall(
  id: number | undefined,
  call: Omit<SearchActionObservation['calls'][number], 'outcome' | 'responseRead'>,
): void {
  const observation = current(id);
  if (!observation) return;
  if (observation.calls.length >= MAX_CALLS) {
    useSearchStore.setState({ actionObservation: { ...observation, truncated: true } });
    return;
  }
  useSearchStore.setState({ actionObservation: {
    ...observation, calls: [...observation.calls, { ...call, outcome: 'pending', responseRead: null }],
  } });
}

export function finishSearchCall(
  id: number | undefined, requestId: string, outcome: 'succeeded' | 'failed',
  responseRead: SearchReadOperation | null = null,
): void {
  const observation = current(id);
  if (!observation) return;
  useSearchStore.setState({ actionObservation: {
    ...observation, calls: observation.calls.map(call =>
      call.requestId === requestId && call.outcome === 'pending'
        ? { ...call, outcome, responseRead: structuredClone(responseRead) } : call),
  } });
}

export function finishSearchAction(
  id: number | undefined, outcome: SearchActionObservation['outcome'], errorKey: string | null = null,
): void {
  const observation = current(id);
  if (observation) useSearchStore.setState({ actionObservation: { ...observation, outcome, errorKey } });
}

export function cancelSearchAction(): void {
  finishSearchAction(useSearchStore.getState().actionObservation?.sequence, 'cancelled');
}
