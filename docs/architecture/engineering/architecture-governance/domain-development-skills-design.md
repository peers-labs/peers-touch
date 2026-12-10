# 领域开发 Skill 的集中源与按需读取

> **Status**: active
> **Created**: 2026-12-07 | **Updated**: 2026-12-07
> **Owner**: Architecture Team
> **Scope**: Skill 职责分组、metadata 发现和宿主投影；自动模块绑定另列为后续建议

## 1. 要解决的问题

更换 Agent 后反复寻找 owner、合同、代码入口和验证方式，会消耗上下文。
项目已有模块登记、知识检索和专项 Skill，本次把业务领域开发入口集中到
`tooling/skills/modules/`，并把启动发现改为只读 metadata。

Agent 先知道有哪些指引，命中领域后再读正文，沿实际修改路径读取必需合同和知识。
全局约束、领域导航、实际命中来源三个尺度一起使用。指南不复制业务架构，
也不把原有开发、验收或资源流程重新实现一次。

本设计属于源码与文档的工程控制面，不引入产品服务、业务状态或运行资源。
一级 `pt-*` 数量增长后，所有项目 Skill 按职责收进同一层分组。分组解决导航，
不改变 owner、调用名称或已有工作顺序。

## 2. 一处源目录，按名称投影

```text
tooling/skills/
├── README.md
├── workflow/
├── design/
├── modules/      # 九个业务指南及 Desktop 平台指引
├── quality/
├── acceptance/
├── runtime/
├── delivery/
├── hosts/
└── authoring/
```

[Skill 总入口](../../../../tooling/skills/README.md)负责发现；
[模块开发指引](../../../../tooling/skills/modules/README.md)集中九个业务入口；
[覆盖表](../../../../tooling/skills/modules/coverage.md)用于按需核对 24 个模块。
Agent 和 Applet 保留名称与支持文件，其他七个领域新增薄指南。
业务领域目录中不再放开发 Skill 源码，架构文档仍在原领域层。
所有项目 Skill 源使用 `<group>/pt-<name>/SKILL.md`，每个分组有导航 README。
`pt-desktop-runtime-projections`属于实现合同，收进 `modules`；启动环境、运行
验证和资源清理收进 `runtime`。设计方法位于 `design`，完成核查和 PR 审查
位于 `quality`，Git 操作和外部发布位于 `delivery`。一个 Skill 只归一组。

现有控制工具仍支持平铺源和一层分组，便于验证安装迁移；本项目源码统一分组，
不保留一级 `pt-*` 或旧路径兼容链接。所有名称在总目录中唯一，源路径
必须留在选定 canonical worktree 内。现有非 `pt-*` 第三方导入链接不作为项目源
读取或投影；它们继续由宿主原有机制管理。

TRAE、Cursor、Codex 的 runtime 入口仍按 Skill 名称平铺为符号链接，指向本目录
中的 canonical 源。分组不改变调用名称，也不产生第二份 git-tracked 内容。

## 3. 发现与阅读分开

```bash
python3 tooling/scripts/agent-integration-control.py catalog --root "$PWD"
python3 tooling/scripts/agent-integration-control.py catalog --root "$PWD" \
  --group modules
```

`catalog` 只读取 `SKILL.md` 的 frontmatter，返回 `name`、`description`、`path`、
`group`。描述沿用正文文件的唯一 metadata，不再保存另一份描述清单。
该动作无需 host、插件或 Hook，不做安装，不写状态，也不读取 Skill 正文。
现有 plain、quoted、folded/literal description 形式均可发现；格式或身份错误
返回具体文件的诊断。

`AGENTS.md §13.2`规定启动发现只读 metadata。匹配任务后读 Skill 正文；依据
实际修改路径运行 `module-governance.mjs context`，再读命中必需合同与知识。
安装/审计仍可为完整性校验读取源文件计算 digest，这不等于注入会话正文。

同一上下文按 canonical 路径与内容摘要去重。范围或来源变化时重新解析，
重读变化和新增来源；尚未读过的必需来源不能因摘要不变而跳过。
新 Agent 或压缩恢复重新取得当前必需正文，不继承未经恢复的“已读”状态。
本规则无法控制宿主自行加载其他上下文的行为，不能承诺模型 prompt cache 命中。

## 4. 现有归属怎样保留

流程与模块是两个独立问题：流程决定本次工作由谁推进、阶段怎样衔接及怎样交付；
模块指南定位代码与合同、说明实现约束、提供验证需求。目录叫 `modules`，不以
泛化的 `development` 命名，避免把模块规则误当作另一套开发流程。
设计、验收、部署等专项 Skill 为某一步提供程序，也不据此前缀归为完整流程。

| 内容 | 负责的来源 | 领域指南提供什么 |
| --- | --- | --- |
| 全局约束和项目整体关系 | AGENTS、开发规范、架构与 First Principles | 阅读前提 |
| 业务、平台、共享能力合同 | 原架构和平台文档 | 必需/条件阅读入口 |
| 模块 ID、owner、路径、依赖与能力 | `architecture-modules.json`及合同 | 引用现有 module ID |
| 稳定故障知识 | `docs/knowledge/` 的 `owns:` 和原文 | 沿用现有检索 |
| 开发、运行、验收与交付 | `pt-dev-workflow` 和各专项 owner | 回报影响与验证需求 |

`pt-god-view`仍选择唯一负责流程；`pt-dev-workflow`在 Research 中选择参与领域；
`pt-read-before-edit`继续负责修改前的必需阅读。跨领域工作加载全部参与指南，
但不递归读取所有依赖模块的实现文档。
一个流程内组合多个模块指南。模块指南不重启 Intake、选择 Plan 策略、分配
资源或决定交付权限；需要相应操作时向原流程和专项 owner 提供输入。

Agent 的确定性 `ModuleImpact`实现保留在其 Skill 中。其他领域指南不会伪装成
已有同样的影响分类器；需要此能力时，由该领域 owner 提供真实政策与验证。

## 5. 迁移与失败处理

安装只写用户选定 worktree，沿用 `make skills IDE=<host>`。Hook 独立可选；
没有 Hook 仍可查询 metadata、手动检索合同和正常开发。

| 情况 | 当前处理 |
| --- | --- |
| 两个源目录同名 | `CANONICAL_SKILL_DUPLICATE`，安装前拒绝 |
| canonical Skill/group/正文为逃逸链接 | 拒绝，不跟随链接加载 |
| metadata 名称不匹配目录或缺描述 | `SKILL_FRONTMATTER_INVALID`，定位文件 |
| 查询不存在的分组 | `SKILL_GROUP_UNKNOWN` |
| 本 worktree 旧 canonical 根投影出现分组 | 转为按名称平铺的逐 Skill 链接 |
| 已移动 Skill 的旧链接指向本 worktree 第一层或一层分组的同名旧源，且旧源已删除 | 自动重指新源 |
| 目标指向其他 worktree 或有同名非项目内容 | 保留并报冲突 |
| module 未登记或合同为 draft | 显式保留缺口和状态，进入原 owner |

逐 Skill 迁移先检查全部目标冲突，再重指旧链接。审计独立检查分组源是否可通过
平铺名称访问，旧根投影隐藏分组时不判 PASS。源码、消费者和引用迁移完成后，
才更新所选 worktree 的安装；不扩大为兄弟 worktree 或全局配置 rollout。
转换旧根投影时，保留原先可访问的第三方入口链接；保留访问不代表将其纳入
canonical 项目源或加载其正文。

## 6. 本轮验证与证明边界

工具回归覆盖 metadata 无正文、只读且无需插件、现有描述形式、分组发现、
同名拒绝、源逃逸拒绝、旧链接迁移、冲突保留及三种宿主的安装/审计。
九组的发现与投影均须覆盖；脚本中的仓库深度、动态读取、质量规则与 registry
路径同步迁移。冻结快照、历史计划及退役路径的负例保留原来源，不改写成新源证明。
Agent 的影响政策测试和 18 个历史重放样例保留原语义。
目录、Skill 引用和 registry 路径须随本变更一起核对。

这些检查证明当前源码的工具和导航行为。真实宿主是否接受新目录、是否额外
加载正文，仍须按宿主现场观察分类；不能由离线安装测试推断。
实际 token 节省尚无相同任务的前后对照，不承诺节省百分比。

后续评估使用 Bot 头像、Chat 存储、Identity 登录、Federation、跨领域修改和
工程文档等代表任务，记录必需来源覆盖、实际读取路径/字节、重复量与调用次数。
有 tokenizer/usage 数据时再比较 token，不能为了预算截断必需合同或知识。

## 7. 后续自动模块绑定

当前 metadata 查询与模块 context 分别工作：context **尚不返回领域 Skill**。
Agent 通过总目录选择指南，再运行原 context；没有新增绑定 JSON、回执字段
或自动路由器。本次集中源与按需读取已可独立使用。

若后续需要机器绑定，在现有 context 解析器扩展 module ID 到 Skill 名称的引用，
保留 registry 的唯一 owner、路径和能力定义。绑定引用必须校验存在性与摘要；
回执 schema、消费者和测试同时变更，不能用兼容包装绕过 closed schema。
不另存描述正文，也不让目录替代读取完成、源码证明或编辑授权。

Federation、Notification、Applet 业务的登记缺口及 Applet 业务架构缺口仍由原
owner 处理。是否新增平台/共享能力开发 Skill，取决于真实可复用的开发程序，
不取决于目录数量。知识层采用 `no_growth_needed`：本次未确认新的业务不变量
或付费故障，不把目录设计另抄为知识正文。
