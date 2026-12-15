# type: skill —— 给 Agent 的指令包

最简单的类型。载荷是 `SKILL.md`（YAML frontmatter + Markdown）和可选资源，
本身不执行代码。

## 何时选

一套可复用流程、风格/评审规则、清单或领域知识；Agent 用已有工具完成。
需要实时工具/数据选 mcp，需要界面选 applet，需要捆绑多类组件选 agent。

## 包结构

```text
skills/peers.changelog-draft/
├── plugin.json
└── skills/changelog-draft/
    ├── SKILL.md
    └── references/style.md
```

## plugin.json

```json
{
  "schema": "peers.plugin/v1",
  "id": "peers.changelog-draft",
  "type": "skill",
  "name": "Changelog Draft",
  "version": "0.1.0",
  "description": "把已合并提交整理成更新日志的 Agent 技能。",
  "platforms": ["desktop", "web", "android", "ios"],
  "runtime": { "kind": "agent-package" }
}
```

## SKILL.md 合同

- 首行 `---`，另一个 `---` 结束 frontmatter；`name` 与技能目录同名、
  kebab-case、非空、≤64 字符；`description` 必填、≤1024 字符，写清触发时机。
- 正文 UTF-8、Station 安装上限 100,000 字符；长材料放 `references/`、
  `templates/`，用相对链接。
- `scripts/` 下或 `.sh/.bash/.zsh/.py/.js/.ts` 归为脚本资源，运行需审批；
  图片/PDF/压缩包归为资产。

```markdown
---
name: changelog-draft
description: 把已合并提交整理成更新日志。用于准备发布、写 release notes。
---

# 更新日志起草
1. 收集上个标签以来的合并提交。
2. 按 新增/变更/修复 分组。
3. 每条写成用户可获得的变化。

语气见 [风格指南](references/style.md)。
```

## 今天怎么验证

把内层 `skills/changelog-draft/` 打 ZIP（SKILL.md 在根或一层目录；排除
`.DS_Store`/dotfiles），桌面 **设置 → 技能 → 上传 ZIP**，或 Station
`POST /agent/skill/install`。绑定 Agent 后测触发/不触发/读参考三类提示。

ZIP 限制：≤512 KiB、≤128 文件、单文件 ≤64 KiB、资源合计 ≤256 KiB。
安装会过安全扫描（注入/外传/破坏命令/混淆/挖矿）。

## 注意

技能 ZIP 导入以 SKILL.md 为入口，不解析外层 `plugin.json`；`plugin.json`
服务于 peers-plugins 源仓与签名目录。两者都要齐全才算完整插件。
