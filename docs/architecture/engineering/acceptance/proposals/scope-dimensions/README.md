# 空间与业务双维度验收

> **Status**: proposed · **Updated**: 2026-11-27  
> **Owner**: Acceptance Infra  
> 本提案已补充 Agent 自审的使用约定；新增入口语义尚未实现。

日常直接说要验什么，助手负责选择空间、模块、覆盖深度和必要资源。
先看[一页使用说明](usage.md)，S/B 编号用于内部模型及详细报告。

| 你说 | 本轮验什么 |
| --- | --- |
| 验收这次改动 | 改动影响的要求及必要依赖，空间自动匹配 |
| 单站验 Chat | 单 Station 的 Chat 全量 |
| 双 Federation 跨站验 Chat 和 Social | 两模块在指定跨站关系下的全量 |
| 单站验 Chat，这轮 Agent 先不验 | Chat 全量，明确排除 Agent 业务 |
| 全部业务都验，包含 Agent | 全部模块的适用要求及缺口 |
| 继续 / 重跑 | 沿用原范围；有效证明保留，重做失败、阻断或失效项 |

每轮开跑时给一句范围说明，然后执行，不把常规参数选择变成确认流程。

| 维度 | 选择 |
| --- | --- |
| 空间级别 S | S1 单 Station；S2 双 Federation（跨站）；S3 多 Federation |
| 业务模块 | Chat、Agent、Social 等现有 Domain，可选一个或多个 |
| 业务覆盖深度 B | B1 本次改动；B2 所选模块全量；B3 全部业务 |

业务维度由“模块＋覆盖深度”共同组成。平台、硬资源上限和预算继续单独指定。
空间与业务级别分别选择，S2 不自动要求 B2。

拟统一到一个日常命令：

```bash
make acceptance
make acceptance SPACE=1 MODULES=chat
make acceptance SPACE=1 MODULES=chat EXCLUDE=agent
make acceptance ALL=1
```

默认验本次改动；指定模块默认模块全量；`ALL=1` 才选择全部业务。
已有高级入口及 CLI 仍使用原 Runner。具体映射见 [integration.md](integration.md)。

当前已核对：现有 unit/global 和空间选择器存在；快捷入口没有模块筛选；
模块全量模式尚不存在。12 个 Domain 文件中，Channel 尚未进入 Domain 总索引。
125 个产品 Feature 中只有 2 个接入了单位集、共 3 个 Case。新增筛选不能消除这些缺口。

本次仅产出模型评审，不执行 Agent 业务，也不改变此前 Settings 验收的阻断结论。

- [一页使用说明](usage.md)
- [设计与事实依据](design.md)
- [选择字段与覆盖率口径](data-model.md)
- [决策及替代方案](decisions.md)
- [现有入口和代码映射](integration.md)
- [文件职责](module-layout.md)
- [独立复核结论](review.md)

接受后由现有 Acceptance owner 更新正式合同及实现。本目录不构成新的运行时模块、
资源管理器、审批入口或第二套场景目录。
