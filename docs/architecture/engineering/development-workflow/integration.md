# 新流程如何接入现有工具

> **Status**: active
> **Created**: 2026-09-13 | **Updated**: 2026-10-17
> **Owner**: Platform Team

本文定义[重构设计](./design.md)的当前接入和切换边界。项目只有一套自包含流程。

## 1. 从用户需求到实际操作

用户提出需求后，Agent 按[规范研发流程](../../../global/workflow.md)明确目标、读取标准、形成必要方案，再操作指定 worktree。

普通修改不调用 `dev-start` 来获得写权限。小改动直接使用编码与小修 Skill，验证范围按实际变化决定。

UI 反馈经同一 `dev-work.mjs intake --kind ui-feedback` 进入 Design，登记直接
更新原型总账，随后通过 `ui-review`、`ui-confirm` 或 `ui-admit` 及 `before-implement` 完成
[总账 §4.2](../prototypes/README.md#42-完整界面的确认与生产准入)。
God View、原型设计、小修和缺陷处理 Skill 都转交这个 Intake；它们不写第二份
状态，也不通过 `dev-start` 创建必需 Task。生产 Vite 和 review 读取同一总账，
原型 Portal 可展示草稿；原始 Native Journey 与正式 Acceptance 继续各司其职。

复杂任务需要恢复时才初始化任务记录，计划引用显式提供。现有 `dev-start` 可转为创建这类记录的入口，但不能把裸跑默认变成独占整个 worktree 的声明，也不能用模糊“quick fix”目的代替真实需求。

需要运行环境时，调用既有 Profile 和运行入口。计划与任务记录可以说明要用什么，但实际资源请求必须由 Runtime/Suite 检查，不能以 task 存在或 Hook 放行取得权限。

## 2. Skill 的具体变更

所有工作组织 Skill 引用同一规范，不复制另一套完整流程。共同要求包括：

- 删除“先建立 OWNER/登记才能使用或写文件”的要求。
- 删除缺少 Hook、宿主 ID 或无关关闭记录时整个需求停止的要求。
- 保留明确 worktree、分支、范围和已有改动核对。
- 保留 `git worktree add` 的硬禁令；只有用户显式要求创建 worktree 才能执行，
  不从 Plan、Task、调度、冲突、验证或恢复推导创建授权。
- 正式计划按需使用；用户不建计划的要求不能被工具、评审或测试覆盖。
- 创建复杂正式 Plan 时，`pt-architecture-execution-methodology` 生成效果维度与
  criterion crosswalk，`pt-plan-and-document` 持久化 `outcome-comparison.md`，
  `pt-dev-workflow` 在验证和交付阶段回填实际结果。
- 连续执行不在每个任务或评审步骤再次确认；已有授权复用。
- 运行、安全、质量和业务验证按自身合同处理，未授权操作和未验证结果不能放行或报成功。

Agent 执行标准不依赖 Hook。没有自动注入时直接读取相关文档与 Skill；不以提示故障为借口跳过规范。

## 3. 安装只更新选定工作区

保留 `make skills IDE=<host>` 与现有 installer，不增加安装入口。Skill 安装和可选 Hook 的状态分开报告：Skill 可用不必要求 Hook 可用。

安装 preflight 校验源目录、目标目录、符号链接、解释器及配置合并范围。Hook 自检使用安装后的命令原文和受限 PATH；不能生成“已安装”回执却未验证命令能执行。

只改明确选定目标 worktree 的投影，保留其他插件配置。目标外 worktree、
共享 `.code-workspace` 和全局 IDE Hook 均不读取、不比较、不修改。
目标 worktree 位于多根工作区时，也不能按第一个 folder 或安装源路径选择操作 authority。

提示配置未加载时，说明实际缺少的是自动提示；正常编码、运行入口和质量检查仍可继续。发布到更多 worktree 是独立范围，按批准列表逐个核验，不一键覆盖全部窗口。

## 4. 资源请求与安全检查

`make profile`、`make station`、`make desktop` 等既有入口继续调用同一 `devctl`/运行实现。共享资源权限与独占通过具体请求处理，不再从机器开发总账寻找“拥有此资源”的任务。

修改 `machine-dev-registry.mjs` 的 runtime intent 消费点时，必须保留：

- reviewed Profile 和目标主机/URL 一致性；
- 非 stable reviewed Profile 的直接操作能力、worktree-local Profile 的直接创建
  边界，以及 stable reset 保护；
- 本次操作的精确部署、重启或数据范围权限；
- 本机端口组、设备、客户端存储和共享远端部署目标的冲突；
- OS-held lease、锁内复查、进程身份和清理归属；
- 构建源码、部署产物与验证对象的一致性。

调用者提供的 `ownerAction` 不是 Runtime 参数，也不能绕过 Profile capability、
目标、源码或租约。runtime lease 验证与任务无关，不等于取消运行验证。

共享测试环境由 Suite 准备一次，场景附着其 manifest。资源不够时暂停相关场景，不能变更环境身份或重新分配他人账号来躲冲突。

## 5. Acceptance 与审查

`acceptance-run.py` 直接拥有 Gate/Plan 范围解析；Gap Detector 直接拥有变更范围、
Plan 与 run 输入。独立 `acceptance-admission.*` 已删除。质量证据、Completion
Review 和 PR 计划输入均不依赖旧 mount/Session。

调用者显式提供计划、验证范围、当前源码和证据。是否允许正式验收由实际前置功能结果、能力合同与 Runtime 判断；取消的是开发登记的机械前置，不是正式证据的必要条件。

新范围在 `.registry` 和 Gate 中按当前能力登记，沿用现有 framework 运行路径。无效或旧证据拒绝；framework 自测与真实业务验证分别输出。业务缺口交由业务 Acceptance 处理，不由 Infra 补造身份、mock 或降低断言。

PR 无 Plan 时继续支持 `- None`。有明确计划时只验证该输入，不从分支或扫描目录推断任务归属。部署、合并和发布授权仍分别判断。

`plan-package.mjs` 对既有未带 Outcome Comparison 的 Plan 保持只读兼容；新复杂
Plan 在当前合同内校验计划区 digest、五类效果维度、criterion 到全部 Task/Gate 的
覆盖及结果状态，不新增 `schemaVersion`。实际结果更新不改变 Plan digest，但会使
引用旧完整报告摘要的 completion evidence 过期。

## 6. 切换与既有任务

源码在当前工作区完成一批能力的全调用迁移后，删除该能力的旧路径；测试使用临时目录隔离，不安装到其他活跃窗口。

旧活跃任务及机器记录保留。新代码不从旧 OWNER、grant、work.json 或 PlanMount 猜权限；恢复旧需求时以明确需求、计划引用、当前源码和实际结果重新确认，历史 PASS 不作为新 PASS。

切换选定工作区前，确认该工作区没有仍在执行同一工具路径的旧实例。不能强制终止其他任务，也不能修改绑定到其他窗口的投影。需要等待旧任务时，仅等待该切换，文档调查与不冲突源码工作继续。

回退使用已知源码和安装配置，不伪造旧回执。旧环境、数据库和资源占用不由回退脚本重置。记录格式切换只处理显式选定任务，无兼容双写或跨工作区自动迁移。

## 7. 同步文档与知识

本目录的产品定义、操作合同、数据约定、状态呈现、Hook 接入、完成审查和验收要求，在同一实施改动中采用本设计。`local-dev/` 和 `toolchain/` 更新对应边界，AGENTS.md 删除冲突的强制流程段。

现有 knowledge 中涉及 OWNER authority、登记前置、mount 占用及全局关闭准入的条目，按其 superseded 规则保留历史，不直接删除。仍有效的源码范围、权限、安全、真实证据和资源复用原则保留。

机器注册、权限与真实租约保持独立 owner。IDE Hook 只提供建议上下文，其缺失不影响
正常研发。

## 8. 接入验收

验收从真实消费者入口开始：用明确需求在无 Hook 的工作区完成修改，用另一个 worktree 并行完成不冲突修改，执行复杂任务的中断恢复，再验证资源冲突和未授权操作被实际入口拒绝。

离线事件回放证明输出合同。真实 IDE smoke 仅在需要诊断宿主差异时执行，不进入
整体完成门；正式业务验收继续在要求的 Native/服务环境执行，不能由 Hook 测试代替。

达到这些条件后才报告该批能力完成；整体重构完成还要搜索所有旧调用方和投影，确认没有残余机制继续要求 OWNER、全机任务登记或通用 PlanMount。
