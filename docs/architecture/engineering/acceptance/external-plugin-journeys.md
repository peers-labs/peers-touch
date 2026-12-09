# External Plugin Journeys — 跨仓 Journey 注入契约

> **Status**: active
> **Version**: v1.0
> **Created**: 2026-12-09
> **Owner**: Acceptance Infra（入口与契约）+ 各插件仓 Domain Owner（Journey 内容与证据）
> **Module**: `tooling/acceptance/gates/agent/external_plugin_journey.py`

---

## 1. 所有权原则

Peers-Touch 主仓库（`shuxian/peers-touch`）拥有**平台能力**（受管插件生命周期、Runner、
Evidence 合同、Domain onboarding 标准），但**不拥有某个外部 Provider/插件专属的 Journey**。

当一个能力以独立插件仓交付时（例如 `shuxian/peers-plugins` monorepo 中的 `llmbox/`
子包），其端到端 Journey——产品步骤、驱动脚本、断言、夹具编排说明与证据——必须在
**插件仓内版本化管理**；主仓库只提供一个**通用注入入口**，把 Gate 执行委托给插件仓的
Journey manifest/runner，并交接证据与源码身份。

```text
peers-plugins/<plugin>/acceptance/
  journey.manifest.json     # Journey 身份、场景、命令、环境契约、证据位置
  run-*.mjs / *.py          # 真正的产品动作与接收端断言（owner: 插件仓）
  evidence/                # 基线证据（可提交）+ runs/（运行产物，gitignore）

peers-touch（主仓）
  tooling/acceptance/gates.yaml                         # Gate 条目 = 注入入口
  tooling/acceptance/gates/agent/external_plugin_journey.py  # 通用适配器（无业务步骤）
  docs/.../acceptance/external-plugin-journeys.md        # 本契约
```

这与 `domain-onboarding.md` 的主仓内 Domain 接入互补：主仓内产品域仍按
Feature → Capability → Domain → Registry → Gate 接入；跨仓插件 Journey 走本契约，
不在主仓复制第二份操作脚本或证据语义。

## 2. Journey Manifest 契约

插件仓在 `<plugin>/acceptance/journey.manifest.json` 声明（`schemaVersion: 1`）：

| 字段 | 职责 |
|------|------|
| `journeyId` | 全局稳定 ID，同时作为主仓证据指针目录名 |
| `owner.repo` / `owner.subpackage` | 插件仓坐标与子包 |
| `plugin` | `id`/`version`/`kind` 与被测包路径；插件身份必须与 `provider-plugin.json` 一致 |
| `entry.runner` / `entry.workingDirectory` / `entry.timeoutSeconds` | 默认 runner 与执行 cwd（相对 manifest 目录） |
| `entry.requiredEnv` / `optionalEnv` | 运行所需环境（如 `DASHBOARD_USERNAME/PASSWORD`、`STATION_BASE_URL`） |
| `scenarios[]` | 每个场景 `id`、`runner`、`mode`（`real-browser`/`api`/...）、步骤摘要、`proof` |
| `evidence` | 运行输出目录约定与已提交基线位置、脱敏要求 |
| `mainRepoInjectionEntry` | 回指主仓 Gate/适配器/契约文档 |

Manifest 只描述“执行什么、需要什么、证据在哪”，不承载业务完成语义；成功判定仍由
runner 的真实产品动作与 source-bound evidence 决定。

## 3. Runner 契约

- 可使用任意语言/运行时（当前首个实现为零依赖 Node ≥22 ESM，使用内置 `fetch` 与全局
  `WebSocket` 驱动 CDP）；通过 manifest 的 `argv` 风格命令声明。
- 从环境读取目标 Station 与凭据；**不得**在提交内容中硬编码主机、用户家目录绝对路径、
  密码、JWT、`sk-` 密钥或会话令牌。Chromium 等工具链应可通过环境变量覆盖并自动发现。
- 退出码约定（主仓适配器据此映射 Gate 状态）：
  - `0`：全部断言通过（`PASS`）；
  - `2`：产品步骤/断言失败（`FAIL`）；
  - `3`：前置条件缺失（无凭据、无插件包、无浏览器、manifest 不可解析）（`BLOCKED`）；
  - 其它非零：执行错误（`ERROR`）；超时由适配器映射 `TIMEOUT`。
- 证据写入 `evidence/runs/<timestamp>/`（结构化 JSON + 截图/日志），并保证脱敏；
  一次性基线证据可提交到 `evidence/baseline-<date>-<profile>/`。
- 环境/账号/Profile 的创建、重置与清理属于 Runtime/Provisioner owner（例如验收用临时
  Dashboard 管理员由环境准备并在结束后删除），不是 Journey 的产品动作。

## 4. 主仓注入入口

Gate 目录注册一个**通用** Gate（首个实例 `agent-provider-llmbox-journey`）：

```yaml
# tooling/acceptance/gates.yaml（JSON 形态）
"agent-provider-llmbox-journey": {
  "argv": ["python3", "-m", "tooling.acceptance.gates.agent.external_plugin_journey", "--plugin", "llmbox"],
  "timeout_seconds": 600,
  "environment": "local",
  "tier": "local-evidence",
  "externalJourney": { "repository": "shuxian/peers-plugins",
                       "manifest": "llmbox/acceptance/journey.manifest.json",
                       "scenario": "panel-lifecycle" }
}
```

适配器 `external_plugin_journey.py` 不包含任何 LLMBox 步骤，解析顺序：

1. `--manifest <path>`；
2. `PEERS_PLUGIN_JOURNEY_MANIFEST`；
3. `PEERS_PLUGINS_HOME/<plugin>/acceptance/journey.manifest.json`；
4. 与主仓同级的 sibling checkout：`<repo-root>/../peers-plugins/<plugin>/acceptance/journey.manifest.json`
   （本地多仓工作区默认布局；CI/其它布局用 `PEERS_PLUGINS_HOME` 显式指定）。

随后：选择 scenario → `shlex` 解析 runner → 以 manifest 目录为 cwd 流式执行 →
注入 `PEERS_TOUCH_REPO_COMMIT` 与 `PEERS_PLUGIN_REPO_COMMIT`（各自 `git rev-parse HEAD`）→
输出 `EXTERNAL_JOURNEY_GATE_RESULT <json>` → 在
`tooling/acceptance/evidence/external/<journeyId>/gate-result.json` 写交接指针
（该路径被 gitignore，不入库），记录状态、退出码、外部证据目录与双仓身份；
退出码透传 runner。`--resolve-only` 只打印解析计划（manifest/cwd/argv/双仓 commit），
供结构检查与排障。

通过项目 Runner 执行：

```bash
python3 tooling/scripts/acceptance-run.py --gate agent-provider-llmbox-journey
# 或直接：
python3 -m tooling.acceptance.gates.agent.external_plugin_journey --plugin llmbox --resolve-only
```

资源/凭据缺失时 Gate 产生结构化 `BLOCKED`（退出 3），不得用 smoke/结构检查冒充功能证明。

### 4.1 发现注册表（Agent 如何知道有哪些外源 Journey）

主仓 `tooling/acceptance/external_journeys.yaml` 是所有外部注入 Journey 的**权威枚举目录**
（JSON-in-YAML，与 `gates.yaml`/`domains/index.yaml` 同约定）。每条记录绑定
`journeyId ↔ gateId ↔ 插件仓坐标 ↔ manifest 路径 ↔ 场景/环境 ↔ 基线证据`。
Acceptance Agent 在 Step 1 范围盘点时必须运行：

```bash
python3 -m tooling.acceptance.gates.agent.external_plugin_journey --list
```

该命令读取注册表、校验每个 `gateId` 在 `gates.yaml` 中存在、解析外部 manifest 是否在本机
可用、列出场景与必需环境变量就绪情况及插件仓 commit。即使某外部 checkout 不在本机
（`manifestResolved=false`），条目仍会列出——这是环境/源码可用性缺口，不是覆盖缺失，
从而保证多仓 Journey 不被遗漏。`pt-acceptance-engineering` 的 Required Source Pass 已把
该注册表与本契约列为必读。注册表↔Gate 闭包由
`external_plugin_journey_test.py` 守护。

## 5. 接入一个新的插件 Journey

1. 在插件仓 `<plugin>/acceptance/` 编写 manifest + runner + README，提交并推送插件仓。
2. 在主仓 `gates.yaml` 增加一个 Gate 条目，`argv` 固定调用通用适配器并传 `--plugin <plugin>`
   （无需新增 Python；若需要不同默认 scenario，加 `--scenario`）。
3. 在 `tooling/acceptance/external_journeys.yaml` 增加一条注册表记录（否则 `--list` 不可见），
   并在 `external_plugin_journey_test.py` 的闭包测试覆盖下保持 gate 链接有效。
4. 运行 `python3 -m py_compile tooling/acceptance/gates/agent/external_plugin_journey.py`、
   `python3 -m tooling.acceptance.gates.agent.external_plugin_journey --list` 与
   `--plugin <plugin> --resolve-only`，以及 `make acceptance-validate`（如该 Gate 纳入某 Domain 闭包）。
5. 在具备真实 Station/凭据的 Profile 上执行 Gate，把 source-bound 证据留在插件仓；
   主仓 PR 描述引用插件仓 commit 与证据位置。
6. 跨仓契约本身的演进（例如让 `e2e-execution-hook` 的 `implementations` 引用支持外部
   manifest、把外部 Journey 纳入统一 Evidence Store）属于 Acceptance Infra 变更，
   由 `pt-acceptance-infra-engineering` 走独立设计/计划，不在业务插件 Journey 中私改核心语义。

## 6. 首个接入实例与已证明范围

- 插件仓：`shuxian/peers-plugins`，子包 `llmbox`，Journey 提交 `89a2ac6`。
- 基线：2026-12-09 Profile two（`pt-station-two` @10.37.118.48，主仓 master `126f68b9`）
  真实浏览器面板 Journey 17/17 PASS、0 页面错误；UI 周期后 10 模型发现与
  `glm-5.3-flash` 真实生成 PASS。证据与报告在
  `peers-plugins/llmbox/acceptance/evidence/baseline-20261209-profile-two/`。
- 主仓入口随本契约与 Gate 条目首次引入；该 Gate 在无凭据环境的解析/委托/BLOCKED
  路径已验证，真实功能 PASS 以插件仓基线与后续运行为准。
