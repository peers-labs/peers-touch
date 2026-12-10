# Agent business Acceptance

The executable Gate modules are catalog entrypoints. Shared business Journey
modules own concrete Agent actions and consume the existing native Driver,
Fixture, Suite lifecycle and immutable evidence publication.

`mobile_agent_journey.py` is the sole owner of the dual-mobile Agent directory
actions and reusable Station/Actor/native session lifecycle.
`mobile_directory_native.py` executes the directory contract.
`mobile_turns_native.py` extends that business lifecycle with twenty
attach-only scenarios (ten operations x Android/iOS: `directory`, `model`,
`queue`, `run-now`, `clarification`, `approval-create`,
`approval-reject`, `material-cancel`, `material-model`,
`artifact-versions`) covering native model/history, queue edit/stop-all/
resume, same-Turn clarification and agent-creation decisions.
`mobile_materials_native.py` owns the real OS photo picker/upload/real-model
read Journey, and `mobile_artifacts_native.py` owns exact-version artifact
bytes, native Save/share-panel readback, provider path fences and scoped
output cleanup; `mobile_artifacts_native_test.py` locks version identity,
filename/path boundaries, iOS provider-root rules and Suite fixture fencing.
Registered Gate entrypoints do not import each other; the Journey modules are
consumed by the Turn Gate entrypoint.

The Mobile coverage and exact unproven scopes live in
`tooling/acceptance/features/mobile-agent-directory.yaml` and
`tooling/acceptance/features/mobile-agent-turns.yaml`.
Source checks and E2E preparation never substitute for installed iOS/Android
receivers, live models, or physical device evidence.
