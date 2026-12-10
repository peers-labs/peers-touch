# 加固预期效果与实际验证

## Outcome Comparison Contract

```json
{
  "kind": "peers-touch-outcome-comparison-contract",
  "schemaVersion": 1,
  "planId": "FH-20261207",
  "plannedSectionDigest": "sha256:4f8c0410ad9c5decc21456bbe96a505c52da8a577be9d0762b8ed8e2f830e7d8",
  "criteria": [
    {"id": "FH-O01", "dimension": "user-experience", "title": "保持现有操作流", "taskIds": ["FH-06", "FH-08"], "gateIds": []},
    {"id": "FH-O02", "dimension": "product-capability", "title": "可信交接与成员变化", "taskIds": ["FH-03", "FH-05", "FH-07"], "gateIds": []},
    {"id": "FH-O03", "dimension": "architecture", "title": "统一验证与明确边界", "taskIds": ["FH-01", "FH-02", "FH-08"], "gateIds": []},
    {"id": "FH-O04", "dimension": "technology", "title": "编码、密码学与游标失败安全", "taskIds": ["FH-01", "FH-02", "FH-03", "FH-04", "FH-05", "FH-06", "FH-07"], "gateIds": []},
    {"id": "FH-O05", "dimension": "quality-operations", "title": "可复现证据与无兼容切换", "taskIds": ["FH-01", "FH-02", "FH-03", "FH-04", "FH-05", "FH-06", "FH-07", "FH-08"], "gateIds": []}
  ]
}
```

## Planned Outcome Comparison

### FH-O01：保持现有操作流

SOURCE_FACT，设备核对与恢复已有实现。本次不改变 UI 操作流，
只收紧错误身份和损坏材料的拒绝行为，没有直接视觉效果。

### FH-O02：可信交接与成员变化

SOURCE_FACT，交接 payload 尚无后继信任材料，验证永久固定创始节点；
MLS 已具备生命周期。目标是授权交接后可续写、移除成员无法读取后续消息，
同步恢复不跳事件。

### FH-O03：统一验证与明确边界

SOURCE_FACT，Federation 绕过 signedlog，重放不检查签名。
目标是唯一规范编码器、统一信任验证器、客户端密码学与 Station 治理分工清晰。

### FH-O04：编码、密码学与游标失败安全

SOURCE_FACT，payload hash 使用错误包装，DR header 认证与失败状态需收紧。
目标是三语言规范字节一致、恶意编码拒绝、DH/计数器/认证失败不损坏状态，
游标仅在可信提交后推进。

### FH-O05：可复现证据与无兼容切换

SOURCE_FACT，现有测试不能证明本次改动。目标是实际协议向量、
真实算法实例与临时数据库验证，旧格式直接删除，回滚依赖 VCS revert，
产品验收未运行项明确 UNPROVEN。

## Actual Outcome Results

原加固实现后的 2026-12-08 复核发现两个 P1：bootstrap 覆盖已授予的治理角色、
未经认证的历史包触发业务冻结。两项现已修复；同时统一角色投影与本地接收者边界、
复用事务成功后的已验证 head、只写变化投影，并升级 OpenMLS 删除 panic 文本补丁。
当前修复范围和未证明部分见 [repair-review-20261208.md](repair-review-20261208.md)。

前一轮整轮检查绑定 `c5be59c86495538805ace47088f809a9b6fd23b0` 的干净源码：
Messaging Core 234 项、Device Link 12 项、七组三语言规范协议向量、
Station Federation/Key Exchange/Recovery/identity 全范围及相关竞态检查通过。
日志、退出码、检查前后提交与 tree、日志 SHA-256 记录于机器证据
`final-audit/provenance.json`。当前未提交修复不再与此历史基线源码等价。
本轮重新运行 Federation/Conversation 全范围 race、Messaging Core 234 项、
Station production build 和聚焦 vet；全部通过。Station 全量测试编译仍因基线
已有的 dashboard 文件服务替身失败；用 HEAD 源码 overlay 重现相同错误。
当前源码等价和日志哈希见机器证据根
`$HOME/.local/state/peers-touch/acceptance/fh-20261208-structure-review/`
下的 `source-binding-final.json`。
冻结计划和本页 Planned 段均保持不变；三个 Native 适配点的实际范围修正记录在
`audit-corrections.md`。原生扫码/恢复、跨设备、真实网络、PostgreSQL 并发与正式
Acceptance 仍为 UNPROVEN，因此用户体验和产品能力效果只报告 PARTIAL。

## Outcome Comparison Results

```json
{
  "kind": "peers-touch-outcome-comparison-results",
  "schemaVersion": 1,
  "planId": "FH-20261207",
  "sourceIdentity": "59c186ead9c924417e01250fe1b4107bb0b96774 + reviewed worktree; source-binding-final.json",
  "items": [
    {"id": "FH-O01", "status": "PARTIAL", "actualEffect": "复用现有核对和恢复算法，源码无 UI 操作流调整；错身份和损坏材料拒绝，真实恢复保持身份密钥。", "evidenceRefs": ["completion-review.md", "boundary-verification.md", "$HOME/.local/state/peers-touch/acceptance/fh-20261207/final-audit/provenance.json"], "deviation": "原生扫码、恢复操作和完整客户端运行未验证。"},
    {"id": "FH-O02", "status": "PARTIAL", "actualEffect": "application 交接后后继独立密钥可续写，旧节点拒绝；真实 MLS 移除设备不可读写新消息，离线 sibling 补齐两 epoch；同步重试不跳事件。", "evidenceRefs": ["completion-review.md", "federation-verification.md", "sync-verification.md", "$HOME/.local/state/peers-touch/acceptance/fh-20261207/final-audit/provenance.json"], "deviation": "交接未新增管理 HTTP/UI；跨 Station 真网络和跨设备产品表现仍未验证。"},
    {"id": "FH-O03", "status": "PASS", "actualEffect": "signedlog 为编码真源，LedgerVerifier 统一历史认证、增量和治理角色；bootstrap 仅登记本地接收者，事务持久化变化投影，复制错误不写 Federation 生命周期；IK/DSK/X25519 唯一实现，Station 治理未进入 Messaging Core。", "evidenceRefs": ["repair-review-20261208.md", "boundary-verification.md", "$HOME/.local/state/peers-touch/acceptance/fh-20261208-structure-review/repair-structure-recorded-final.json"], "deviation": "原全范围结构 PASS 漏掉两个 P1，已撤回；当前 17 个修复文件重新审查通过。三个 Native 适配点的原范围修正仍见 audit-corrections.md，冻结 Plan 未改变。"},
    {"id": "FH-O04", "status": "PASS", "actualEffect": "七组三语言字节/哈希/签名一致；非规范 wire 拒绝；DR 全头认证、DH/溢出与认证失败保留可用状态；MLS 和恢复失败不安装候选；cursor 从持久化 head 恢复。", "evidenceRefs": ["completion-review.md", "../../../chat/messaging/crypto-hardening-verification.md", "$HOME/.local/state/peers-touch/acceptance/fh-20261207/final-audit/provenance.json"], "deviation": "PASS 限于源码与真实算法/临时 SQLite；不包含真实网络、PostgreSQL 或原生客户端。"},
    {"id": "FH-O05", "status": "PARTIAL", "actualEffect": "当前修复检查有源码和日志哈希绑定，结构决策可验证；旧角色写入和生命周期端口、MLS panic 文本捕获删除，未运行产品范围与真实失败逐项保留。", "evidenceRefs": ["repair-review-20261208.md", "audit-corrections.md", "$HOME/.local/state/peers-touch/acceptance/fh-20261208-structure-review/source-binding-final.json"], "deviation": "Station 全量测试编译被基线既有 dashboard 替身阻塞；完整 Native、真网络、PostgreSQL 和正式 Acceptance 未运行。旧数据仍由操作者重建。"}
  ]
}
```
