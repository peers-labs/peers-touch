# 领域开发 Skill 的模块覆盖

> **Status**: active
> **Created**: 2026-12-07 | **Updated**: 2026-12-07
> **Owner**: Architecture Team
> **Scope**: 当前开发导航与 registry 覆盖；不作功能验收结论

从[模块开发指引](./README.md)进入；只有核对模块覆盖时才读取本文。下表引用
[模块 registry](../../../docs/architecture/engineering/architecture-governance/architecture-modules.json)，
不另维护模块路径、owner 或能力声明。

## 1. 24 个登记模块怎样取得指引

“相关入口”表示任务可适用的导航，不要求每次调用一行中的全部 Skill。

| 登记模块 ID | 相关开发或专项入口 | 覆盖边界 |
| --- | --- | --- |
| `agent` | `pt-agent-development` | 保留 Agent 影响与证明政策 |
| `bot` | `pt-bot-development` | Bot 产品 owner；发布交给 Conversation |
| `search` | `pt-search-development` | 检索投影与业务来源分别负责 |
| `chat-group-calling` | `pt-chat-development` | 按 Calling/group 合同进入 |
| `chat-storage-governance` | `pt-chat-development` | 按设备存储合同进入 |
| `cross-station-social` | `pt-social-development` | 跨站合同及实际参与平台 |
| `oauth-login-broker` | `pt-identity-development`、`pt-oauth2-client-2-vercel` | 开发与部署分别进入 |
| `mobile-scan-login` | `pt-identity-development` | 保留扫码登录草案状态 |
| `station-access-lifecycle` | Identity 导航中的 Station Access 合同 | 平台准入仍有独立 owner |
| `node-connectivity` | 模块合同；`pt-local-dev-env` 按环境任务适用 | 不归 Federation 领域开发 |
| `x-config` | 模块合同；`pt-x-config-deploy`、`pt-x-config-catalog-publish` 按运维任务适用 | 运维入口不代替开发合同 |
| `cross-client-runtime` | 模块合同；`pt-desktop-runtime-projections` 仅覆盖 Desktop | 双端共享边界仍查 registry |
| `mobile-social-parity` | 模块合同；原型相关 Skill 按任务适用 | Mobile 平台适配与 Social 真源区分 |
| `ui-system` | 模块合同；`pt-frontend-component-tree-review` 等按任务适用 | 审查程序与系统规则区分 |
| `secure-content` | 模块合同、`pt-dev-workflow` | 共享安全能力不搬入业务指南 |
| `shared-schema` | 模块合同、`pt-dev-workflow` | 共享 schema 由原 owner 维护 |
| `runtime-secrets` | 模块合同；`pt-local-dev-env` 按环境任务适用 | 密钥生命周期独立负责 |
| `acceptance` | `pt-acceptance-infra-engineering`、`pt-acceptance-engineering` | Infra 与业务注入分工保留 |
| `architecture-module-governance` | `pt-architecture-design-methodology`、`pt-skill-author` | 目录与发现工具的治理边界 |
| `development-workflow` | `pt-dev-workflow` 及窄职责配套 Skill | 开发生命周期 owner |
| `local-dev-control-plane` | `pt-local-dev-env` | 运行环境 owner |
| `release-distribution` | 模块合同；`pt-github-release`、`pt-desktop-trial-packaging` 按交付形态适用 | 专项入口不代表完整发布生命周期 |
| `api-ownership` | 模块合同、架构方法按任务适用 | API owner 规则来自原合同 |
| `experience-design` | `pt-product-design-methodology`、`pt-prototype-design`、`pt-quality-check` | 设计与评审分工保留 |

合同入口、具体路径与能力以 registry 当前记录为准。平台、共享能力及工程模块
已有独立合同；没有专用开发程序的模块先进入合同，不按目录数量生成空壳 Skill。

## 2. 九个领域与模块登记的区别

九个业务领域现在都有开发指南。Agent、Bot、Chat、Social、Identity、Search
有领域根下的登记模块；Federation、Notification、Applet 业务目前仍没有。
这表示登记缺口，不表示它们没有源码或合同，也不阻止按指南定位现有 owner。

Applet 入口还列出 Note、Applet Catalog 独立已接受业务架构集的缺口。
Applet Runtime 和开发 Skill 不消除这些缺口。Social、Identity 等入口中的
draft/design 文档仍按原状态使用。

## 3. 核对方法

```bash
python3 tooling/scripts/agent-integration-control.py catalog --root "$PWD"
node tooling/scripts/architecture/module-governance.mjs validate
node tooling/scripts/architecture/module-governance.mjs context \
  --changed-file <repo-relative-path>
```

canonical 项目 Skill 当前有 54 个，其中 9 个位于 `modules/`。既有 10 个
非 `pt-*` 第三方链接指向宿主管理目录，不计入 canonical 项目源。
此前“57 个、540,605 字节”的扫描包含这 10 个导入链接，并非 57 份项目自有源码。

metadata 查询只输出名称、简介、路径和分组；context 只输出索引回执。必需正文
仍要实际阅读，当前两者没有自动模块到 Skill 的绑定。计数与查询只能证明导航
结构，不能证明产品验收、实际 token 节省或新 Agent 已掌握全部规则。
