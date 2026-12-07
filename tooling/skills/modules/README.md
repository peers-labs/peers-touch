# 模块开发指引 Skill 集

> **Status**: active
> **Created**: 2026-12-07 | **Updated**: 2026-12-07
> **Owner**: Architecture Team
> **Scope**: 九个业务领域及 Desktop 平台的实现导航；不表示相关功能已验收

本目录回答“怎样开发这个模块”；工作流程由 `pt-dev-workflow` 等原 owner 负责。
每个业务领域保留一个模块指南，全部集中在本目录。选定工作流程后读取参与领域指南，
再按实际修改路径取得必需合同和知识。业务规则保存在原架构文档中，避免每换一个
Agent 都重新定位 owner，也避免把全部正文放进初始上下文。

模块指南只提供源码与合同入口、实现边界和验证需求。它不选择 Plan 策略、
重启研发阶段、分配运行资源或决定交付权限。流程 Skill 也不复制各模块的技术
规则：例如 Bot 修改使用既有开发流程，同时加载 Bot 指引；跨 Bot/Chat 的修改
在同一流程内组合两份指引。

## 1. 选择领域

领域划分沿用[业务领域入口](../../../docs/architecture/domains/README.md)。

| 领域 | 开发 Skill | 当前合同入口 |
| --- | --- | --- |
| Agent | [pt-agent-development](./pt-agent-development/SKILL.md) | [Agent](../../../docs/architecture/domains/agent/README.md) |
| Bot | [pt-bot-development](./pt-bot-development/SKILL.md) | [Bot](../../../docs/architecture/domains/bot/README.md) |
| Chat | [pt-chat-development](./pt-chat-development/SKILL.md) | [Chat](../../../docs/architecture/domains/chat/README.md) |
| Social | [pt-social-development](./pt-social-development/SKILL.md) | [Social](../../../docs/architecture/domains/social/README.md) |
| Identity | [pt-identity-development](./pt-identity-development/SKILL.md) | [Identity](../../../docs/architecture/domains/identity/README.md) |
| Federation | [pt-federation-development](./pt-federation-development/SKILL.md) | [Federation](../../../docs/architecture/domains/federation/README.md) |
| Notification | [pt-notification-development](./pt-notification-development/SKILL.md) | [Notification](../../../docs/architecture/domains/notification/README.md) |
| Applets | [pt-official-applet-development](./pt-official-applet-development/SKILL.md) | [Applet 业务](../../../docs/architecture/domains/applets/README.md)、[Applet Runtime](../../../docs/architecture/platform/applet-runtime/README.md) |
| Search | [pt-search-development](./pt-search-development/SKILL.md) | [Search](../../../docs/architecture/domains/search/README.md) |

Agent 和 Applet 保留原有名称与执行工具；其余七个入口提供薄的开发导航。
跨域修改加载参与
领域的指南，不因为一个领域使用共享能力就把共享规则搬入该领域。

### 平台实现指引

| 平台 | 开发 Skill | 当前合同入口 |
| --- | --- | --- |
| Desktop | [pt-desktop-runtime-projections](./pt-desktop-runtime-projections/SKILL.md) | [Page / Runtime / Boot kernel](../../../docs/client/desktop/runtime-projections.md) |

Desktop 指引约束页面、投影与启动内核的实现，不负责启动环境或分配资源。
其他平台、共享能力和工程控制面沿用既有合同与专项入口。

## 2. 取得本次路径的上下文

从用户明确选定的 worktree 执行；多个路径重复传入 `--changed-file`：

```bash
node tooling/scripts/architecture/module-governance.mjs context \
  --changed-file apps/station/app/subserver/bot/domain/bot.go
```

当前回执包含命中模块、必需合同路径、知识路径、原型关系与内容摘要。Agent 仍须
实际读取必需正文。回执当前**不返回领域 Skill**，应先通过本目录或 metadata 查询
选择指南。没有 module 命中时，回到领域/平台合同确认覆盖缺口。

目录发现命令：

```bash
python3 tooling/scripts/agent-integration-control.py catalog --root "$PWD" \
  --group modules
```

## 3. 与原流程配合

1. 保留用户选定的 worktree，取得项目整体约束和负责本次工作的流程。
2. 从本目录选参与领域，读取对应 Skill；按其导航选择子模块合同。
3. 按实际修改路径取得 context，读取全部命中的必需文档、知识与原型合同。
4. 沿本次调用或契约关系扩展到依赖模块，读当前代码确认 owner 和数据流。
5. 把影响、验证要求与未证明行为交回
   [pt-dev-workflow](../workflow/pt-dev-workflow/SKILL.md)。运行资源、验收与交付沿用原 owner。

同一上下文按 canonical 路径和内容摘要避免重复读取；尚未读过的必需来源仍须读取。
新 Agent 或压缩恢复时重新取得当前必需正文，不能把旧回执当作已读状态。

## 4. 维护边界

[模块覆盖表](./coverage.md)记录九个领域与 24 个 registry 模块的关系，只在核对
覆盖时阅读。Federation、Notification 和 Applet 业务的模块登记缺口仍存在；
Applet 业务合同缺口及其他领域的 draft 来源也仍按原入口处理。

指南新增不代表架构已接受或产品已验收。稳定规则写回原合同，已付出代价的故障
写入对应知识，导航变化同步本目录与 Skill。职责划分见
[Skill 总入口](../README.md)，集中源与按需读取见
[集成设计](../../../docs/architecture/engineering/architecture-governance/domain-development-skills-design.md)。
