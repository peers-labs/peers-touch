# 与现有框架的关系

> **Status**: proposed · **Updated**: 2026-11-27  
> **Owner**: Acceptance Infra

## 拟议入口

```bash
make acceptance
make acceptance MODULES=chat SPACE=1
make acceptance MODULES="chat social" SPACE=2
make acceptance MODULES=chat CHANGE=1 SPACE=1
make acceptance MODULES=all EXCLUDE=agent SPACE=1
make acceptance ALL=1
```

CLI 对应拟扩展 `--coverage unit|module|global`、可重复的 `--module` /
`--exclude-module`，空间沿用原 `--level`、`--topology-group`。
上述是接口提案，当前代码尚不能按该写法执行。

| 日常输入 | 正式请求 |
| --- | --- |
| 不指定模块或 ALL | unit，本次改动的目标，空间 auto 或指定关系 |
| `MODULES=chat`，不加 CHANGE | module，Chat 全量 |
| `CHANGE=1`，可加 MODULES | unit，可收窄到指定模块的改动目标 |
| `MODULES=all EXCLUDE=agent` | module，除 Agent 外的模块全集 |
| `ALL=1` | global，全部业务；与模块子集、CHANGE 或业务排除冲突时拒绝 |

自然语言含义见 [usage.md](usage.md)。助手在调用原 Runner 前正规化请求，
显示范围说明并直接执行；自然语言解释不替代原 compiler 的合法性验证。
B2/B3 与 Feature 子集参数冲突。不存在新的独立执行器或自动许可来源。

原有 `acceptance-unit/global` 与 `acceptance-single-station`、`acceptance-cross-station`、
`acceptance-multi-federation`，以及提案中的 `acceptance-module`，作为高级入口调用原 Runner。
空间快捷入口默认 B1；unit/module/global 表达对应深度。
入口名字不能暗示固定业务套餐，新增 module 入口仍待实现。

## Owner 映射

| 现有路径 | 目标责任 |
| --- | --- |
| `tooling/acceptance/domains/index.yaml` | 完整模块目录；补齐现有 Channel |
| `domains/*.yaml`、`capabilities/*.yaml`、`features/*.yaml` | 既有产品归属、义务、适用关系与断言真源 |
| `core/requirement_scope.py` | 业务根选择、模块并集、依赖闭包、空间及排除冲突、去重和冻结 |
| `tooling/scripts/acceptance-run.py` | 原请求入口、参数正规化、原 Session/Runner 执行与封存 |
| `tooling/make/acceptance.mk` | 统一日常入口，正规化 SPACE/MODULES/CHANGE/ALL/EXCLUDE，调用原 Runner |
| 原 coverage / report / proof owners | 同一 frozen scope 的分模块投影和资格判定 |

保留原 Provisioner、Machine Dev、Gate、Suite、Evidence Store 和证明读取；
不增加另一套执行器或场景套餐表。跨模块共享生产者只执行一次，
拆分原子 Gate 的语义归业务 owner，不能由 Core 为通过筛选而裁剪原断言。

接受后，选择定义并入正式 `requirement-scope.md`；用原执行入口和模块 registry
承载新决策与合同。提案目录不长期成为第二份 active 真源。
旧 scope 不自动解释成新维度；续跑及历史证据按原身份处理。

## 不随此提案改变的事实

此前 Settings 与 Desktop-Mobile 的实跑阻断仍未解决；新增选择方式不提供产品 PASS。
空间关系的现有语义检查缺口须保持显式；模块筛选不构成 Federation 关系证明。
Agent 被完整纳入模块目录，但本次评审不执行 Agent；业务 Case 接入仍由原 owner 负责。
