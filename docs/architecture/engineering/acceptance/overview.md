# Acceptance — 场景验收使用概览

> **Status**: active
> **Version**: v1.4
> **Created**: 2026-11-26 | **Updated**: 2026-12-13
> **Owner**: Acceptance Infra / 各业务 Domain owner
> **Module**: `tooling/acceptance/`

Acceptance 面向产品开发者，用于运行已接入的产品场景，检查实际行为是否符合
预期，并生成带证据的验收结果。

## 能做什么

- **验收本次改动**：按代码变化选择需要验证的场景。
- **验收指定场景**：例如两端登录后进入 Chat、消息互发、跨站投递、权限撤销
  或恢复；实际操作和平台以该场景的声明为准。
- **选择验收环境**：按场景要求使用单 Station、双 Federation（跨站）、
  多 Federation 和不同客户端。
- **查看结果**：了解验了什么、哪些要求通过、哪里失败或未执行，以及耗时和证据。

当前自动单位集已接入同站 Desktop + iOS 混合 Chat，以及 Desktop Chat
Details 分隔线；其他场景可使用已有的指定验收入口。全局验收仍有接入与环境缺口，见
[范围与当前限制](requirement-scope.md) 和 [场景覆盖报告](coverage-report.md)。

## 开始前准备什么

1. **场景**：明确要做的操作、预期结果和涉及的平台。已有场景直接选择；
   新场景先按 [场景接入标准](domain-onboarding.md) 补齐验收定义和实现。
2. **源码**：使用本次要验证的代码。原生、远端场景需满足其干净提交和构建要求。
3. **环境与设备**：配置开发/测试 Profile，提供场景所需的 Station、Relay、
   客户端及真机或模拟器。配置方法见 [开发环境准备](../../../global/local-dev-environment.md)。
4. **测试角色与数据**：声明账户、权限和初始数据，由场景的准备脚本创建和清理。
   不需要手动复刻整套准备流程，见 [运行准备与场景接入](../../../../tooling/acceptance/README.md)。

## 怎么开始

### 快捷范围：默认、一级、二级、三级、全局

| 选择 | 验收范围 | 快捷命令 |
|---|---|---|
| 默认单位集 | 本次改动影响的场景及必要依赖，自动选择拓扑 | `make acceptance-unit` |
| 一级：单 Station | 受影响的单站功能，如 Chat、Social、Agent、Applet，以及必要入口、设置和权限 | `make acceptance-single-station` |
| 二级：双 Federation（跨站） | 受影响的双 Federation 发现、权限、业务投递与接收；按合同验证互通或拒绝 | `make acceptance-cross-station` |
| 三级：多 Federation | 受影响的多上下文、成员重叠、无共享或多共享关系及业务隔离 | `make acceptance-multi-federation` |
| 显式全局 | 全部适用的产品要求；未接入的要求仍列为缺口 | `make acceptance-global` |

三个级别都从全部业务域中按本次改动、显式 Feature 和必要依赖选择场景。
**Agent 属于候选范围**；命中 Agent 或其已声明消费关系时须纳入，未接入则报告缺口。
各模块具体验什么见 [业务范围矩阵与 Agent 示例](requirement-scope.md#每个级别具体验哪些业务)。
指定 Feature 加 `FEATURE=<feature-id>`；全部适用产品要求使用显式全局。

**当前限制**：二级当前仍按 Station 数量筛选，双 Federation 与多 Federation
的约定尚未在筛选规则中完整区分。截至 2026-12-13，新单位集仅覆盖两个 Chat
Feature、三个 Case（均为单站）；Agent 域 46 个 Feature 均未声明 `unitVariants`
接入新单位集。Feature/Wired 总数以自动生成的
[coverage-report.md](coverage-report.md) 与
`make acceptance-coverage-report` 为准，勿手工维护这里的计数。
二级、三级和全局入口已实现，相关业务接入仍有缺口。
详细选择规则和限制见 [范围规则](requirement-scope.md#快捷范围与一级二级三级)。

在仓库根目录使用已准备的 Acceptance Python，验收本次改动：

```bash
export PATH="$PWD/.local/acceptance/python-venv/bin:$PATH"
make acceptance-unit
```

首次运行指定场景，可先预览选择范围和所需资源，再执行：

```bash
python3 tooling/scripts/acceptance-run.py --coverage unit \
  --level 1 --feature chat-mixed-client-same-station --dry-run

make acceptance-single-station FEATURE=chat-mixed-client-same-station
make acceptance-report
```

CLI 的 `--level 1/2/3` 分别对应单 Station、双 Federation（跨站）、
多 Federation；二级当前沿用 `cross-station` 参数名。
预览不会启动产品资源。执行时，框架按场景准备资源、运行操作、保存证据并清理。
缺少场景定义、环境或设备时，会报告具体阻塞项；结果以实际执行和证据为准。

## 按需查看细则

| 需要解决的问题 | 文档 |
|---|---|
| 新增或修改一个产品验收场景 | [场景接入标准](domain-onboarding.md) |
| 配置服务、Profile、客户端与设备 | [开发环境准备](../../../global/local-dev-environment.md) |
| 选择指定场景、查看报告、处理运行失败 | [操作指南](../../../../tooling/acceptance/README.md) |
| 控制范围、平台和资源数量 | [范围规则](requirement-scope.md) |
| 时间预算与续跑 | [执行预算](execution-budget.md) |
| 查询已接入场景及证明状态 | [覆盖报告](coverage-report.md) |
| 开发验收框架本身 | [架构设计](design.md)、[模块职责](module-layout.md)、[证据模型](data-model.md) |
