# 双维度验收设计

> **Status**: proposed · **Updated**: 2026-11-27  
> **Owner**: Acceptance Infra

## 事实与问题

| 结论 | 分类 | 当前依据 |
| --- | --- | --- |
| 空间分组与 unit/global 已实现，`--feature` 选择细粒度功能 | verified_fact | [scope compiler](../../../../../../tooling/acceptance/core/requirement_scope.py#L235-L295)、[Make](../../../../../../tooling/make/acceptance.mk#L28-L96) |
| scope compiler 没有模块选择参数和模块全量模式 | verified_fact | 同上，函数选择参数及 `mode` 校验 |
| 显式 Feature 之外仍会补入变更路径命中的目标 | verified_fact | compiler L258–265；模块筛选不能仅在 CLI 增加一个参数 |
| 已有 Chat、Agent 等 12 个 Domain；Channel 缺总索引条目 | verified_fact | [Domain 总索引](../../../../../../tooling/acceptance/domains/index.yaml)、同目录 `channel.yaml` |
| 125 个产品 Feature 中，单位集只接入两个 Feature、三个 Case | verified_fact | [当前覆盖合同](../../coverage-report.md)及 Feature 文件复核 |
| 业务范围增加三级深度，并与空间关系独立组合 | proposal | 本次用户要求 |

当前基础是框架所在工作树 `peers-touch`，HEAD
`d16a3c72f64b03028f801fbde16cbc86190bcc5e`。本提案不声称另一工作树已具备新接口。

## 选择语义

空间级别沿用[现行命名](../../requirement-scope.md)：S1 单 Station；
S2 双 Federation（跨站）；S3 多 Federation。Case 的真实成员关系、客户端方向和
身份约束决定适用性，不以固定资源配额定义级别。
现有 S2 仅检查 Station 数量、S3 仅检查至少两个 Federation，仍有语义校验缺口；
不能把现有检查强度当成完整证明。

业务深度定义如下：

| 深度 | 目标义务 | 默认模块 |
| --- | --- | --- |
| B1 本次改动 | 改动影响的要求、受影响消费方和必要前序 | 自动解析；显式模块限制本轮业务目标 |
| B2 模块全量 | 所选模块的全部已登记产品要求，按空间和平台确定适用范围 | 必须显式选择模块 |
| B3 全部业务 | 全部模块的产品要求，按空间和平台确定适用范围 | 全部模块 |

B1 的模块选择不自动升级成模块全量。B2 不依赖“这次刚好改了哪些文件”来决定目标。
B3 包含 Agent；限制到 S1 后，报告标题必须写“全业务 / 单 Station”，不能写全空间通过。
不指定空间的 B3 保持现有 global 的全部适用 variant 语义。

模块采用现有 Domain ID：`chat`、`agent`、`social`、`federation`、
`station-access`、`desktop-shell`、`mobile`、`applet`、`station-dashboard`、
`channel`、`oauth-login-broker`、`x-config`。索引须补齐后成为可枚举的模块真源；
模块 → Capability → Feature 的关系由声明推导，不从文件名或字符串前缀推断。
同一 Feature 可以服务多个模块，框架自检作为 supporting obligation 单列。

用户入口和默认含义统一由 [usage.md](usage.md) 定义：日常自然语言驱动，
终端用原 `make acceptance` 正规化请求；S/B 保留在内部合同和详细报告中。
助手给出开跑说明后执行，普通选择不新增确认步骤。

## 编译与权威

**Viewpoint: Control Plane。** 箭头表示范围编译步骤；输入约束来自原合同。

![双维度范围编译](../../scope-dimensions-proposal.svg)

原 Runner 接收请求；原 scope compiler 同时消费模块声明、业务深度、空间及平台条件。
B1 先从全部实际改动计算已声明的消费影响，再用显式模块条件筛选本轮业务目标；
这样公共鉴权的改动仍能命中 Chat，不会因为鉴权属于另一个模块而漏验。
模块之外的受影响业务单列为未纳入本轮，不自动执行，也不据此宣称整次改动已完整验收。
B2 从所选模块全集建立目标，B3 从全部业务建立目标。
随后补必要前序，确定各完整生产者的可行拓扑，最后冻结范围。
空间匹配后的闭包须再次检查资源和排除约束，不能保留来自不适用 Case 的游离 Gate。

| Owner | 责任与输出 | 边界 |
| --- | --- | --- |
| Domain / Capability / Feature | 产品要求、归属、适用关系及原始断言 | 不决定资源许可和执行身份 |
| Registry / behavior-rules | B1 的改动影响依据 | 不替代 B2 的模块全集 |
| scope compiler | 闭包、合法性、去重、选择理由和 frozen scope | 不创造缺失业务场景或改写 Oracle |
| 原 Runner / Session | 执行、预算、续跑及封存 | 不根据环境方便程度换范围 |
| 原 Provisioner / Machine Dev | 精确资源准备、租约及清理 | 不以 S/B 数字授予安装、重置或发布权限 |
| 原 proof reader / reporter | 当前源码的证明资格与分模块投影 | 不将目录完整、检查通过或 UI 截图当成产品 PASS |

模块并集按稳定 Case / variant / producer ID 去重。跨模块的 supporting 前序可以执行，
必须显示原因；补入公共前序后不能反向扩散成所有模块的全量验收。

## 无 AI 的确定性执行边界

正式请求可直接由命令行、配置文件或 CI 提供。AI 是可选的自然语言输入适配器，
不参与运行时场景归属、依赖闭包、资源许可和 PASS/PROVEN 裁决。
所有入口消费同一声明版本和规范请求，进入原 scope compiler、Runner 与 proof reader。

固定请求、声明、代码变更、源身份及预算条件时，范围选择和依赖顺序应可重复。
实际执行结果来自真实系统观察，可能因环境变化不同；判定规则保持固定。
业务模块只声明 Case、Gate、依赖和断言，共用原资源准备、Suite、清理和证据机制。

缺少 Case、规则、装备或有效证据时由脚本返回明确缺口或阻断，不能由 AI 补猜后放行。
Agent 业务自身可以调用模型，模型返回作为被测数据；
判定仍由已声明断言和证据合同完成，模型不充当验收裁判。
审美或开放文本质量等无法用已声明客观断言核销的要求，单列人工评审及未证明状态。

## 排除、冲突与缺口

- `EXCLUDE=agent` 表达本轮不执行 Agent 业务。若完整生产者或必要依赖必须执行
  Agent 业务，返回显式范围冲突；不得静默运行、删断言或宣称剩余范围完整通过。
- 显式 Feature 与模块条件矛盾、未知模块、空模块全集、B3 加模块限制，均在资源准备前拒绝。
- B2/B3 不接受 Feature 子集筛选；B3 不接受业务排除。需要排除 Agent 的模块全量请求
  可用 B2 的 `MODULES=all EXCLUDE=agent`，明确标为所选模块全集。
- 一个原子 Gate 若同时承担所选和被排除模块，只有业务 owner 已注入独立生产者才能切片。
- Case 明确不适用于本空间时单列原因。缺失 `execution` 或适用性无法判断时保留
  `BUSINESS_INJECTION_REQUIRED`，不能用“不适用”掩盖。
- 共享的 Case 只执行、统计一次；各模块可引用同一证据，模块计数不能直接相加作为总量。
- 已冻结的 S、业务深度、模块、排除项和平台条件参与 scope digest；续跑不得改变它们。

完整产品通过还要求适用性已知、注入缺口为空、必要义务证明有效及清理完成。
空选择、阻断、缺失平台、缺失 Case 都不能得到“模块通过”。

## 可验证的设计要求

1. B1/Chat 不把未变动 Chat 功能自动升级为全集；B2/Chat 在无改动时仍选择该模块完整要求。
2. B2/Chat＋Social 的共享 Case 不重复运行；依赖说明区分业务目标和 supporting 前序。
3. S1/S2/S3 可与每个 B 深度独立组合；资源上限不满足时准备前阻断。
4. B3/S1 明示空间边界；B3 默认包含 Agent，未注入 Agent 仍降低完整性。
5. 排除 Agent 与必要原子生产者冲突时拒绝，不能删掉 Agent 断言继续报告完整 PASS。
6. 选择参数任一变化都使原范围续跑失配；历史原始证据不被改写。
7. 未映射模块、Channel 索引遗漏、适用性未知和 Case 缺失都保留可追踪缺口。
8. 新报告显示 S/B/模块、目标与前序、适用要求分母、已执行/有效证明/阻断/缺口，避免重复计数。

这些是待实施的验证要求，当前没有宣称新增模式、原生产品证明或执行效率已通过。
