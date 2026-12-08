# Research Notes

> **Status**: active
> **Version**: v1.0
> **Created**: 2026-07-07 | **Updated**: 2026-12-08
> **Owner**: Peers Touch Team

---

## 1. Document Scope

本目录存放外部项目、参考实现和工程实践的研究材料。

本文档定义：

- `docs/research/` 的研究材料入口。
- 每份研究材料的主题与适用范围。

本文档不定义：

- Peers-Touch 当前正式架构边界；正式真源仍以 `docs/architecture/`、`docs/client/`、`docs/station/`、`docs/global/` 为准。
- 具体实施计划；需要落地时应迁移到对应模块的 execution plan 或任务账本。

---

## 2. Research Index

| 文档 | 说明 |
|------|------|
| [lobehub-engineering-infra.md](./lobehub-engineering-infra.md) | LobeHub 工程基建研究：E2E、质量门禁、插件/扩展机制、发布与自动化治理 |
| [search-current-state-and-benchmarks.md](./search-current-state-and-benchmarks.md) | Search 现状（空 stub/独立资产/历史）与行业参照；范围已按 D-19 收窄为封闭域，公网/OS 资料仅历史调研 |
| [element-screenshot-source-mapping-20261208.md](./element-screenshot-source-mapping-20261208.md) | Element 双端营销合成图来源映射：左侧 Element Web/Desktop 与 matrix-js-sdk 调用链，右侧 Element Pro for work / Element X iOS 与 Matrix Rust SDK，以及 ESS Pro 商业边界 |
