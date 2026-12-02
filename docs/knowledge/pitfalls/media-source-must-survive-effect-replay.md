---
kind: pitfall
title: Media sources must survive effect replay and resource-state transitions
status: active
owns:
  - packages/ui/web/src/media.tsx
related:
  - docs/architecture/platform/client/ui-system/specs/media.md
  - docs/knowledge/invariants/app-layer-must-not-restyle-primitives.md
referenced-by: []
detected: 2026-11-18
owner: Client Platform / UI System
---

# Media sources must survive effect replay and resource-state transitions

## Symptom

Agent output preview mounted an audio control with no `src`, zero readyState
and unknown duration. The generated WAV was valid. React StrictMode repeated
the effect cleanup/setup without destroying the DOM element.

## Root cause

MediaPlayer cleanup removed the source and called `load()`, but setup did not
restore it. DOM props were unchanged, so React did not reapply the attribute.
Resource availability and rendered element lifetime are also independent of
the resource ID/source pair: a loading resource may mount its player later.

## Mitigation

Pair source restoration in setup with pause/source removal/load in cleanup.
Run the effect when resource availability or local decode failure changes as
well as when its identity changes. The shared media primitive owns this rule;
Agent pages continue to compose AudioPlayer and VideoPlayer.

## How to detect a recurrence

Mount a valid WAV/WebM through AudioPlayer/VideoPlayer under StrictMode.
Assert a nonempty currentSrc, positive duration, and advancing currentTime
after a user play action. Switch resource, close the preview and unmount:
the old element must be paused and its source removed.

Also cover loading → available with the same resource ID/source, and
available → unavailable. A control tag or a successful network response does
not prove playback. The 2026-11-18 implementation report records the browser
reproduction and repair; prototype evidence remains separate from production
Agent execution proof.
