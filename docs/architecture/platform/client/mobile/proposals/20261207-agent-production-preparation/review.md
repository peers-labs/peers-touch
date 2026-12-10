# 准备审查

> **Status**: draft
> **Updated**: 2026-12-07
> **Owner**: Mobile / Agent
> **Target**: 本目录准备提案及明确的 Mobile Agent 接线范围
> **Review mode**: 当前 Agent 的独立 findings-first 自查；不是第三方签名或正式 Acceptance

## 先列发现

| 级别 / ID | 发现 | 方案处理 |
|---|---|---|
| P1 / MAP-R01 | 固定社交单槽 realtime 若直接用于 Agent，会替换原流且不支持原 POST 身份/游标 | F04/F11、G03 明确隔离句柄、fixed operation 与两 cursor；V03 前补合同 |
| P1 / MAP-R02 | 原队列 edit 只有文字，原型却允许完整快照；原型 run-now 直接把活动工作置 stopped | F10/F16、G04 作为原 Owner 合同差距；V04/V05 必须原子、版本化且等待 cancel 确认 |
| P1 / MAP-R03 | 普通 `assistant` 补建不能证明内置小派或并发唯一身份 | G02/V01 明确新内置标记、账号隔离、核心保护及旧对象不被接管 |
| P1 / MAP-R04 | 目录/操作 UI 无完整 native surface，Mobile Acceptance 注册与 whole-product inventory 未覆盖 Agent | G01/G08 分开准入与真实证据，不伪造 adapter 或 native PASS |
| P1 / MAP-R05 | Desktop bounded topic scan 与单 Agent session_search 不满足账号全局检索承诺 | G05/V11 要求原查询 Owner 补合同，不能将 50-topic 扫描当全量搜索 |
| P1 / MAP-R06 | 原 Mobile admission 的 freshness 归 Social，shared cache 的存在也不等于原生安全草稿就绪 | G03/V09 接原 Session 与 domain readiness；原 typed draft、native adapter、scope 清理逐项核对 |
| P1 / MAP-R07 | 如果把首轮回答作为全部交付，会遗漏管理、附件、审批、成果、恢复与列表 | 明确 V03 仅内部检查点，首次交付 V01～V11；其他广告能力 V12～V15 单独闭环 |
| P2 / MAP-R08 | 当前 HEAD 不能描述未提交原型，旧截图数与旧导航确认不能代表本次全部方向 | 保存文件摘要和 dirty 状态；以最新产品条款及当前原型为准，原生全为 UNPROVEN |

这些是接线准备中的实际缺口，不是本次新引入的生产代码缺陷。提案已把它们
转为可追踪依赖、原 Owner 和验收判据；尚未修改业务实现来消除它们。

## 完成矩阵

| 本次用户要求 | 状态 | 证据与限制 |
|---|---|---|
| 核对原生入口与接线位置 | DONE | F01～F06；具体 navigation/registry/transport 文件与函数 |
| 说明怎么从原型走到真实工作 | DONE | F07～F20、G01～G08、V01～V15 与原 Owner 映射 |
| 列清顺序、范围与验收 | DONE | execution-model、产品 A01～A11、两 OS 与跨端接收判据 |
| 保留当前 UI 方向 | DONE（方案） | 共享 UI 复用与 geometry/导航约束已列；本次未改呈现 |
| 先不要直接实施 | DONE | 仅提案文档/导航及源码记录；未启动实现或运行 |
| 冻结正式 Plan / 实施就绪 | NOT STARTED | 尚需原 Owner 补充设计和具体切片；本次没有 Plan Version/digest |
| 真实 Mobile Agent 产品能力 | UNPROVEN | 未运行原生 UI、model、Station mutation 或正式 Acceptance |

## 校验范围

本轮执行的是文件存在/链接/源码摘要核对和文档自查。没有运行生产测试、
构建或 Acceptance。`planctl validate` 对本提案 `NOT APPLICABLE`，因为它不是
冻结的 Plan；不能为了得到 PASS 构造 placeholder Plan 或隐藏未接受合同。

没有新增稳定架构规则或修改运行时合同，`no_growth_needed`：已知 UI 与生命周期
约束继续引用原设计和原 knowledge，本次不重复沉淀第二份规则。

## 准备阶段结论（实施授权前）

准备交付成立；可以据此补充原 Owner 合同并制作正式实施计划。当前不能宣称
`implementation-ready`、`delivery-ready` 或 Mobile Agent 已可用。生产实施状态
继续为未启动，运行结果继续为 `UNPROVEN`。

## 持久化命令合同补充审查（实施阶段）

用户之后已授权按 V01～V15 实施；当前进度见 `implementation.md`。
本节是当前 Agent 单独 findings-first 源码审查，不是第三方签名或 native proof。

| 检查 / 发现 | 修正与判定 |
|---|---|
| 原 Channel resolver 缺完整请求 hash、edit/cancel/control 回执 | MCA-D30 接原 TurnAdmission/RevisionCommand，typed lookup 不 dispatch；源码合同审查 PASS |
| 原取消只留 key，changed CAS 可以被旧取消当 replay | 完整请求 hash 和 exact response 与取消同事务；回执失败回滚与归档 replay 测试 PASS |
| pending stop barrier 若直接移除账本，会丢失 APPLIED 确认 | 原 native Agent resolver 留 AcceptedPending，原 worker applied 后 checkpoint；重复 pending/restart 测试 PASS |
| Social consumer 原先 acknowledge 所有 checkpoint | 按原 oneof 投影 family 选择，各只有一个 consumer；TS 与 native 隔离测试 PASS |
| 清稿/readback 失败或账号替换后的晚完成 | apply 完成后才 ack，失败留回执，epoch fence；恢复检查 PASS |
| 纯实现有通过结果但无 native/model/cross-end | 本节只为 SOURCE_CHECK；cursor/cache 已接入，严格 attempt/count 原 reader 已提取复用；导航恢复和 native Journey 仍未闭环 |

该补充保持原产品 North Star 与原 mutation authority，不生成另一份 frozen Plan。
架构合同及当前源码定向检查可继续实施后续闭环；不形成交付就绪声明。
