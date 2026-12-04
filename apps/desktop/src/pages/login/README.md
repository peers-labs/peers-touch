# Desktop login

`LoginPage` directly consumes the shared `AuthSurface` from
`@peers-touch/ui-composite/auth`. The Prototype Portal consumes that same
presentation; its admission is recorded as `desktop-auth` in the prototype ledger.

`useLoginSurface` maps view state, drafts, focus and user intents.
`useLoginController` retains the account/PIN, OAuth cancellation, access-gate
and identity-runtime completion pipeline. `useStationRegistry` owns the local
registry projection. Native `station_probe` verifies candidates without saving;
`station_add` saves only after preview confirmation, before explicit selection.
