# 运行环境与资源

本组准备环境、验证当前源码的运行路径并清理所拥有的资源。它不定义业务实现规则；
Desktop 的 Page / Runtime / Boot kernel 指引位于 [modules](../modules/README.md)。

| 用途 | Skill |
| --- | --- |
| Profile 与本地环境 | [pt-local-dev-env](./pt-local-dev-env/SKILL.md) |
| 运行验证与交接 | [pt-dev-runtime-handoff](./pt-dev-runtime-handoff/SKILL.md) |
| 构建产物与缓存清理 | [pt-debug-space-clean](./pt-debug-space-clean/SKILL.md) |
| 原生 Gate 失败分层分诊（macOS/Linux/Windows/Mobile） | [pt-native-gate-triage](./pt-native-gate-triage/SKILL.md) |

只对用户选定 worktree 和任务拥有的资源操作，沿用各 owner 的权限与证明合同。
返回[总入口](../README.md)。
