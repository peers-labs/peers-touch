# 项目 Skill 总入口

项目编写的 Skill 统一保存在本目录。先发现名称、简介和路径，命中任务后再读取
对应 `SKILL.md` 正文；不要在启动时加载整个 Skill 集。

```text
tooling/skills/
├── README.md
├── workflow/    # 流程选择、推进和变更纪律
├── design/      # 产品、架构、执行设计与原型
├── modules/     # 业务领域和平台的实现指引
├── quality/     # 质量、结构、复审与完成核查
├── acceptance/  # 业务接入、基础设施和证据审计
├── runtime/     # 环境、运行验证和资源清理
├── delivery/    # Git 交付、发布、部署和退役
├── hosts/       # 宿主能力适配
└── authoring/   # Skill 与文档编写
```

每个分组有自己的 `README.md`，Skill 源位于 `<group>/pt-<name>/SKILL.md`，
支持文件跟随 Skill。一级只放分组和总入口；分组不再嵌套。

| 分组 | 数量 | 导航 |
| --- | ---: | --- |
| workflow | 12 | [流程与纪律](./workflow/README.md) |
| design | 7 | [设计与原型](./design/README.md) |
| modules | 10 | [九个业务领域及 Desktop 平台指引](./modules/README.md) |
| quality | 5 | [质量审查](./quality/README.md) |
| acceptance | 4 | [验收与证据](./acceptance/README.md) |
| runtime | 3 | [运行环境](./runtime/README.md) |
| delivery | 8 | [交付与发布](./delivery/README.md) |
| hosts | 3 | [宿主适配](./hosts/README.md) |
| authoring | 2 | [编写与维护](./authoring/README.md) |

## 先选流程，再用模块指引

| 职责 | 回答的问题 | 入口 |
| --- | --- | --- |
| 工作流程 | 本次请求由谁负责，怎样经过设计、实施、验证和交付 | `pt-god-view` 选择 owner，`pt-dev-workflow` 负责开发闭环 |
| 模块开发指引 | 该模块读哪些合同、在哪一层改、有哪些技术约束和验证入口 | [modules/](./modules/README.md)，按业务领域组织 |
| 专项程序 | 某一步怎样设计原型、审查、验收、部署或管理环境 | 其余职责分组，由负责流程按任务调用 |

`pt-*` 是项目命名前缀，不表示所有 Skill 都是开发流程。流程先确定本次工作
的顺序与范围，再组合参与模块的指南和所需专项程序。模块指南提供 owner、
代码/合同入口、实现约束和验证需求，不选择流程、不管理阶段、不重新启动 Intake。
它们回报所需验证，实际执行及证据分类仍交给原流程和专项 owner。

进入模块指引选择 Agent、Bot、Chat、Social、Identity、Federation、Notification、
Applets、Search 或 Desktop 平台。`pt-desktop-runtime-projections`约束客户端实现，
因此属于 `modules`；运行环境准备与资源操作属于 `runtime`。
项目整体约束仍从 [AGENTS.md](../../AGENTS.md)和
[开发规范](../../docs/global/workflow.md)取得。

## 只读取发现信息

从用户明确选定的 worktree 执行：

```bash
python3 tooling/scripts/agent-integration-control.py catalog --root "$PWD"
python3 tooling/scripts/agent-integration-control.py catalog --root "$PWD" \
  --group modules
```

输出仅包含各 Skill 的 `name`、`description`、`path`、`group`，从 frontmatter
取得，不读取正文、执行安装或依赖 Hook。描述不在另一份 JSON 清单中重复维护。
宿主自行提供的发现信息也可使用；正文及其引用仍按当前任务加载。

## 编写与安装

项目 Skill 放在职责对应的 `<group>/pt-<name>/`，名称在总目录内唯一。新增前先查
现有 owner；一个 Skill 只归一组，组合关系通过引用表达。新增或修改时使用
[pt-skill-author](./authoring/pt-skill-author/SKILL.md)，同步分组索引与相关合同引用。

`make skills IDE=<trae|cursor|codex>` 将项目 Skill 按名称平铺投影到所选 worktree
的 `.trae/skills`、`.cursor/skills` 或 `.agents/skills`。源目录分组不改变调用名称；
宿主目录不保存第二份项目源码。现有非 `pt-*` 第三方导入链接不属于项目 canonical
源，本目录查询与安装不沿这些链接读取宿主私有正文。

当前结构和后续自动绑定的边界见
[集成设计](../../docs/architecture/engineering/architecture-governance/domain-development-skills-design.md)。
