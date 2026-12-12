# 文档与模块职责

> **Status**: proposed · **Updated**: 2026-11-27  
> **Owner**: Acceptance Infra

本目录是现有 Acceptance 模块下的提案，不新增运行时或独立架构模块。

| 文件 | 唯一职责 |
| --- | --- |
| `README.md` | 人类入口与评审状态 |
| `usage.md` | 用户驱动、默认含义、续跑和可观察结果的使用合同 |
| `design.md` | 选择语义、Owner、边界及可验证要求 |
| `decisions.md` | 提案决策、替代方案与代价 |
| `data-model.md` | 请求字段、派生报告及完整性口径 |
| `integration.md` | 现有入口/owner 的映射与切换边界 |
| 原 Acceptance 模块中的 `scope-dimensions-proposal.diagram.json` → `.svg` | 从设计派生的提案控制面视图 |
| `review.md` | 事实复核、修正事项及接受边界 |

具体源码 owner 见 [integration.md](integration.md#owner-映射)；
模块产品目录继续从原 Domain 声明读取，不在本目录复制。

当前未登记新的 active architecture module。接受后由现有 `acceptance` 注册投影
补充接受的 ASD 决策、字段合同和对应验证入口，避免创建并行权威。
知识层应更新原 scope-owned / fixed-scope 条目引用接受决策；
当前提案尚未形成稳定规则，因此暂不增加 active 知识条目。
