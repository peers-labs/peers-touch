import {
  api,
  browserWorkerControl,
  browserWorkerInspect,
} from '../../services/desktop_api';

// Supporting calls use the same typed public APIs in dev and packaged builds.
// The native Journey retains ownership of UI actions and receiver assertions.
export const browserJourneyApi = {
  async uploadBrowserTurnArtifact(scope: {
    artifact_id: string;
    conversation_id: string;
    expected_browser_source: number[];
  }) {
    const { artifact } = await api.uploadAgentTurnArtifact(scope.artifact_id, scope);
    return {
      artifactId: artifact?.artifactId,
      stationObjectRef: artifact?.locator?.stationObjectRef,
    };
  },

  async cancelBrowserFixtureTurn({ turnId }: { turnId: string }) {
    const response = await api.cancelAgentTurn(turnId);
    return { ok: true, response: response ?? null };
  },

  inspectBrowserControlMetadata({ sessionId }: { sessionId: string }) {
    return browserWorkerInspect(sessionId);
  },

  replayBrowserControl(input: Parameters<typeof browserWorkerControl>[0]) {
    return browserWorkerControl(input);
  },
};
