# Platform Runtime Foundations

> **Status**: active
> **Version**: v1.2
> **Created**: 2026-10-05 | **Updated**: 2026-10-14
> **Owner**: Architecture Team

---

## 1. Document Scope

This directory contains cross-platform runtime foundations that constrain
multiple processes without owning a product domain.

## 2. Documents

| Document | Scope |
|---|---|
| [external-services.md](./external-services.md) | Canonical registry of third-party/external entities (OpenMLS-style linked libraries vs SearXNG-style runtime services), credentials, optionality, diagrams and where the full BOM/deploy inventory lives |
| [storage.md](./storage.md) | Unified runtime storage roots and path ownership |
| [service-coordination.md](./service-coordination.md) | Relay, Station, Desktop, and Mobile dependency DAG |
| [runtime-secrets/](./runtime-secrets/README.md) | Deploy-time runtime secret classification, authority and reconciliation |
| [node-connectivity/](./node-connectivity/README.md) | Logical Station / node identity, Frame ingress, Circuit v2 and cluster readiness target |
| [node-connectivity/relay-attachment/](./node-connectivity/relay-attachment/README.md) | Active bilateral Station Node to Relay Service attachment lifecycle |
