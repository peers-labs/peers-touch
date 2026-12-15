# 请求与报告模型

> **Status**: proposed · **Updated**: 2026-11-27  
> **Owner**: Acceptance Infra

本合同是拟新增的字段约束。生命周期继续使用原
[Requirement Scope](../../requirement-scope.md)和 Evidence Store，未新增持久状态仓库。

## 规范请求

| 字段 | 类型 / 来源 | 规则 |
| --- | --- | --- |
| `coverageMode` | `unit \| module \| global` | 对应 B1/B2/B3；B 标签仅作展示派生 |
| `topologyGroup` | 现有 `auto / single-station / cross-station / multi-federation` | 对应 S 选择；S 标签仅作展示派生 |
| `requestedModules` | 唯一 Domain ID 列表或 `all` | unit 默认自动解析；module 必须非空，可显式 all；global 必为 all |
| `excludedModules` | 唯一 Domain ID 列表 | 与显式列出的模块或必要义务冲突时拒绝；B2/all 可据此确定模块子集 |
| `featureIds` | 现有细粒度功能条件 | 仅 B1 接受；B2/B3 加 Feature 子集时拒绝，保持“全量”含义 |
| `platformSelection` | 原 runtime cell 选择 | 保留平台证明边界 |
| `topologyConstraints` | 原资源硬上限 | 独立于 S/B，不因级别提升自动放宽 |
| `requestSeconds` | 原总预算 | 预算不影响目标完整性 |

日常 `make acceptance MODULES=chat` 正规化为 module；
加 `CHANGE=1` 正规化为 unit，`ALL=1` 正规化为 global。
高级 CLI 仍明确传 `coverageMode`，S/B 标记不成为用户必须填写的输入。
`global` 与显式模块子集、Feature 子集或业务排除冲突。
`module` 的目标为显式模块全集；`MODULES=all` 可以配合排除条件确定本轮模块全集。
`FEATURE` 不属于请求模块时拒绝；任意模块名拼写错误不能退回 all。

## 原 Scope 的扩展投影

拟给范围选择结构明确版本。请求字段规范化后与当前 source、目录输入及完整义务一起
进入既有 scope digest；B/S 展示标签不另存为可写状态。

`targetFeatureIds`、`consumerFeatureIds`、`prerequisiteFeatureIds`、matrix、
executionUnits、gaps、infeasible 仍由原 compiler 输出。
新增派生投影：

- `targetModules`：业务目标模块；
- `supportingModules`：必要前序的模块及原因；
- `outsideTargetAffectedFeatures`：B1 中已受改动影响但超出显式模块边界的业务；
- `moduleMembershipDigest`：Domain/Capability/Feature 引用的输入内容指纹；
- `excludedRequirements`：明确不适用或显式排除的要求及依据；
- 每项 matrix 的 `moduleIds`：允许多模块归属，Case/variant ID 仍是去重键。

reporter 不重新选择模块，也不为续跑重算另一个范围。选择版本或条件变化时拒绝直接
挂靠旧 Session；历史不可变证据保留原身份和判定。
自然语言中延续的模块、空间和临时排除以本轮已明确请求为依据，不能从邻近工作树、
历史任务或进程名单推断。用户追加目标后产生新范围，原冻结结果不原地改写。

## 分母与结论

每个 S/B/模块组合分别显示：登记要求、适用性已知/未知、可执行项、已执行项、
有效产品证明、失败、阻断、未注入、显式排除和不适用项。
单位集 N 仍按唯一 Case/variant 统计；Feature 登记数量与可执行 Case 数量分别展示。
共享 Case 可被多个模块引用，总 N 按去重集合计算。

适用性未知和未注入要求不能被丢出完整性分母。
`完整通过` 要求该请求范围的适用要求均有有效证明、未知与注入缺口为空且清理完成。
目录枚举完整或 N 个已接入 Case 全通过，只能说明已接入子集的结果。
显式模块外仍有受影响业务时，即使本轮所选范围已证明，整次改动覆盖仍标为 PARTIAL。

## 拟新增的准备前错误

`UNKNOWN_MODULE`、`MODULE_SELECTION_REQUIRED`、`MODULE_FEATURE_CONFLICT`、
`COVERAGE_SELECTOR_CONFLICT`、`EXCLUDED_REQUIRED_OBLIGATION`、
`ATOMIC_PRODUCER_SCOPE_CONFLICT`、`SCOPE_VERSION_MISMATCH`。

以上是提案错误名，未作为现有 API 或已实现状态对外声明。
原 `BUSINESS_INJECTION_REQUIRED` 与资源、平台、证明和清理阻断语义继续保留。
