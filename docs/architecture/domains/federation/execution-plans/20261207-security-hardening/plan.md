# 联邦与共享消息核心加固执行计划

> **Plan ID**: FH-20261207
> **Version ID**: 20261207-security-hardening
> **Created**: 2026-12-07T10:00:00.000Z

用户已授权按方案执行。先完成账本规范编码、验证重放、排序交接三个闭环，
再完成消息密码学、MLS、设备恢复、同步和共享核心边界检查。
本计划的完成范围是下述源码与真实算法/临时数据库验证；跨设备、正式安装包、
网络故障的产品证据单独标记，不能以算法测试替代。

## Plan Version

```json
{
  "kind": "peers-touch-plan-version",
  "planId": "FH-20261207",
  "versionId": "20261207-security-hardening",
  "createdAt": "2026-12-07T10:00:00.000Z",
  "workClass": "infrastructure",
  "architecture": {
    "sources": ["docs/architecture/domains/federation/hardening.md", "docs/architecture/domains/federation/wire-protocol.md", "docs/architecture/domains/federation/module-layout.md"],
    "decisions": ["FH-D01", "FH-D02", "FH-D03", "FH-D04", "FH-D05", "FH-D06"]
  },
  "scope": {
    "sourceClaims": [
      {"pathPrefix": "apps/station", "mode": "exclusive-write"},
      {"pathPrefix": "apps/desktop/src/gen/proto", "mode": "exclusive-write"},
      {"pathPrefix": "apps/mobile/src/gen/proto", "mode": "exclusive-write"},
      {"pathPrefix": "apps/desktop/src-tauri", "mode": "shared-read"},
      {"pathPrefix": "apps/mobile/src-tauri", "mode": "shared-read"},
      {"pathPrefix": "model", "mode": "exclusive-write"},
      {"pathPrefix": "packages", "mode": "exclusive-write"},
      {"pathPrefix": "docs", "mode": "exclusive-write"},
      {"pathPrefix": "tooling/scripts", "mode": "exclusive-write"},
      {"pathPrefix": "tooling/acceptance", "mode": "shared-read"},
      {"pathPrefix": ".gitignore", "mode": "exclusive-write"}
    ],
    "nonGoals": ["Push Gateway", "快照与外部 crate 发布", "旧数据迁移与兼容解码", "自动选举或 BFT", "UI 重设计", "推送、PR、发布、历史重写、其他工作区变更"]
  },
  "tasks": [
    {"id": "FH-01", "workstreamId": "FEDERATION", "path": "tasks/FH-01.md", "dependsOn": []},
    {"id": "FH-02", "workstreamId": "FEDERATION", "path": "tasks/FH-02.md", "dependsOn": ["FH-01"]},
    {"id": "FH-03", "workstreamId": "FEDERATION", "path": "tasks/FH-03.md", "dependsOn": ["FH-02"]},
    {"id": "FH-04", "workstreamId": "CRYPTO", "path": "tasks/FH-04.md", "dependsOn": []},
    {"id": "FH-05", "workstreamId": "CRYPTO", "path": "tasks/FH-05.md", "dependsOn": ["FH-04"]},
    {"id": "FH-06", "workstreamId": "IDENTITY", "path": "tasks/FH-06.md", "dependsOn": ["FH-04"]},
    {"id": "FH-07", "workstreamId": "SYNC", "path": "tasks/FH-07.md", "dependsOn": ["FH-03"]},
    {"id": "FH-08", "workstreamId": "BOUNDARY", "path": "tasks/FH-08.md", "dependsOn": ["FH-05", "FH-06", "FH-07"]}
  ],
  "outcomeComparison": {"path": "outcome-comparison.md"},
  "authorization": {
    "checkpoint": {"localCommit": "allowed", "amend": "denied"},
    "delivery": {"push": "denied", "pullRequest": "denied"},
    "runtime": {"deployProfiles": [], "destructiveResetScopes": []},
    "history": {"rewrite": "denied"}
  }
}
```

## Acceptance Execution

```json
{
  "closures": {"fh-canonical": [], "fh-replay": [], "fh-handover": [], "fh-ratchet": [], "fh-mls": [], "fh-device-recovery": [], "fh-sync": [], "fh-boundary": []},
  "completion": [],
  "full": []
}
```

每个闭环以真实算法或临时数据库的 FUNCTIONAL_CHECK 收口。现有完整产品 Gates
未纳入本次源码加固范围，未运行证据保留 UNPROVEN，不自动扩大验收或占用共享 Station。
本次未选择运行 Profile；源代码检查不启动 Station。

## 评审输入

检查 FH-D01 至 FH-D06 的真源、依赖顺序、旧路径删除、失败不改变状态、
签名身份转移与事务写入 fence。对比协议向量、篡改重放和后继写入的实际结果；
所有可由源码和接受决策裁决的问题由执行 Agent 修正。后续任务仍有依赖时继续执行。
