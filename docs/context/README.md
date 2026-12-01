# Context: Historical Context & Evolution

> **Purpose**: This directory contains historical context, archived planning material, implementation reports, evolution history, ADRs, and proposal-stage architecture notes.
> It is not the current architecture or platform source of truth.

---

## 📂 Directory Structure

```
docs/context/
├── architecture/           # Historical architecture proposals and draft designs
├── decisions/              # Architecture Decision Records (ADRs)
├── implementation-reports/ # Technical implementation reports
├── evolution/              # Development history and daily logs
├── mobile/                 # Mobile proposal-stage architecture notes
└── features/               # Feature planning and archived roadmaps
```

---

## 📋 Contents

### 🧪 Test Resources

**Moved to**: [`docs/knowledge/playbooks/dev-test-accounts.md`](../knowledge/playbooks/dev-test-accounts.md)

### 🧭 Historical Architecture Notes

**Location**: [`architecture/`](./architecture/)

- [**GlobalContext Flutter-Era Current State**](./architecture/globalcontext-flutter-era-current-state.md)
  - Flutter/GetX 时代的 GlobalContext 实现记录
  - 仅用于历史追溯，不是当前共享层真源

- [**Friend Chat Architecture Design**](./architecture/friend-chat-architecture.md)
  - 历史阶段的 Friend Chat 架构提案
  - 含阶段计划和旧目录/旧技术背景，应按历史材料阅读

- [**ICE Capability Architecture Design**](./architecture/ice-capability-design.md)
  - 历史阶段的 ICE 能力设计提案
  - 含阶段计划和旧目录/旧技术背景，应按历史材料阅读

### 📱 Mobile Proposal Notes

**Location**: [`mobile/`](./mobile/)

- [**Tauri Mobile Capability Topology Proposal**](./mobile/tauri-mobile-capability-topology-proposal.md)
  - Mobile 从原生双端转向 Tauri v2 Mobile 主线的方案形成过程记录
  - 当前平台真源见 `docs/client/mobile/base.md`；正式执行计划见 `docs/client/mobile/execution-plans/20260531-tauri-mobile-mainline-migration.md`

### 🏛️ Architecture Decision Records (ADRs)

**Location**: [`decisions/`](./decisions/)

- [ADR-001: Why GetX](./decisions/001-why-getx.md)
- [ADR-002: No StatefulWidget Policy](./decisions/002-no-stateful-widget.md)
- [ADR-003: Proto As Source](./decisions/003-proto-as-source.md)
- [ADR-003: Social Refactor From ActivityPub](./decisions/003-social-refactor-from-activitypub.md)

### 📊 Implementation Reports

**Location**: [`implementation-reports/`](./implementation-reports/)

Technical reports documenting completed feature implementations:

- [**Agent 全生命周期：Peers-Touch 与 OpenCode 源码对比**](./implementation-reports/20261115-agent-opencode-lifecycle.md)
  - 固定源码快照下的能力矩阵、执行调用链、根因、补齐优先级和同题实验方案
  - 附精确行范围、源码摘录及文件 SHA-256；研究结论不代表当前产品已通过运行验收

- [**Android / iOS / Desktop Alignment Audit**](./implementation-reports/20261016-android-ios-mobile-desktop-alignment-audit.md)
  - 基于 `a32dce8acac78794f8775dbad7bb7e6967b74104` 的 Infra、Chat、Social 当前源码快照审计
  - 结合 Native Acceptance、真实截图、确认原型和 Android/iOS 官方规范，对比用户结果、系统链路、架构不对称、证据边界和收敛优先级

- [**Desktop Global Lag Diagnosis**](./implementation-reports/20260706-desktop-global-lag-diagnosis.md)
  - Desktop 一级导航、二级 tab、右键菜单全局卡顿的框架级诊断报告
  - 包含 Vite browser、Tauri bridge、production build/preview、offline/no-gateway 基线边界
  - 对应执行计划见 [`docs/architecture/platform/client/frontend-runtime/execution-plans/20260706-desktop-global-lag-framework-plan.md`](../architecture/platform/client/frontend-runtime/execution-plans/20260706-desktop-global-lag-framework-plan.md)

- [**ActivityPub Implementation Report**](./implementation-reports/ACTIVITYPUB_IMPLEMENTATION_REPORT.zh.md) (32KB)
  - ActivityPub 协议集成的完整实现报告
  - 包含联邦化通信、Actor 模型、消息传递等技术细节
  - **Archived**: 2025-01-05 (from project root)

- [**Reply Field Implementation**](./implementation-reports/REPLY_FIELD_IMPLEMENTATION.zh.md) (5.9KB)
  - Reply 字段实现的技术文档
  - 包含数据模型、API 设计、前端集成
  - **Archived**: 2025-01-05 (from project root)

### 📖 Evolution History

**Location**: [`evolution/`](./evolution/)

Development logs and project evolution records:

- [**Development Daily Log**](./evolution/DEVOLOPMENT_DAILY.zh.md) (11KB)
  - 项目开发日志,记录每日进展和决策
  - 包含问题解决过程、技术选型讨论
  - **Archived**: 2025-01-05 (from project root)

### 🚀 Feature Planning & Roadmaps

**Location**: [`features/`](./features/)

Feature planning documents and roadmaps:

- [**Launch Screen Integration Guide**](./features/LAUNCH_SCREEN_INTEGRATION.md) (6.2KB)
  - Launch Screen 功能的集成指南
  - 包含配置步骤、依赖注入、路由设置、API 集成
  - **Archived**: 2025-01-05 (from project root)

- [**Launch Screen Roadmap**](./features/LAUNCH_SCREEN_ROADMAP.md) (22KB)
  - Launch Screen 功能的完整开发路线图
  - 包含 4 个开发阶段:MVP、数据集成、高级功能、插件系统
  - **Archived**: 2025-01-05 (from project root)

- [**Radar Search Next Steps**](./features/RADAR_SEARCH_NEXT_STEPS.md) (2.5KB)
  - Radar Search 功能的下一步开发计划
  - 包含功能增强、性能优化、用户体验改进
  - **Archived**: 2025-01-05 (from project root)

---

## 🔍 Usage Guidelines

### When to Add Documents Here

Add documents to `docs/context/` when:

1. **Implementation Reports**: Feature is completed and stable
2. **Evolution History**: Recording significant development milestones
3. **ADRs**: Recording decisions, including superseded or historical ones
4. **Feature Planning**: Feature has been planned but not yet started, or completed and archived
5. **Proposal-Stage Architecture Notes**: Draft architecture exploration that should not be treated as current source of truth

### When NOT to Add Documents Here

Keep documents out of `docs/context/` when:

1. **Current Source of Truth**: Architecture, platform, and coding rules that actively constrain implementation
2. **Active Developer Entry Docs**: Project entry points and always-current navigation
3. **Current Execution Plans**: Ongoing plans that belong under a domain's `execution-plans/`

### Archive Metadata

When moving documents here, add metadata at the top:

```markdown
> **Archived**: 2025-01-05  
> **Original Location**: `/PROJECT_ROOT/FILENAME.md`  
> **Reason**: Feature completed and stable
```

---

## 📚 Related Documentation

- [Project Identity](../global/project-identity.md) - What is Peers-Touch?
- [Architecture Overview](../architecture/architecture.md) - System architecture
- [Docs Entry](../README.md) - Start here for document layering and navigation
- [Extended Index](../meta/INDEX.md) - Complete directory index

---

*Last Updated: 2026-04-12*
