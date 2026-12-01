# Agent 生命周期对比：固定版本源码证据索引

> 日期：2026-11-15。以下是源码证据，不是产品运行验收结果。
> 每个条目包含固定提交、路径、行范围和整文件 SHA-256。
> 精确摘录见同目录 JSON 的 `sources[].excerpts`。

[研究报告](./20261115-agent-opencode-lifecycle.md) · [完整摘录 JSON](./20261115-agent-opencode-lifecycle.sources.json)

Peers 相对链接从本目录返回仓库根；OpenCode 链接固定到 GitHub 提交。
远端链接未做网络可达性验证。可用本地同提交文件与 JSON 摘录核对。
SHA-256 对原文件字节计算；行号从 1 开始，摘录按 UTF-8 `splitlines()` 获取。

## 快照

| 仓库 | 提交 |
|---|---|
| Peers-Touch | `78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a` |
| opencode | `024a1462f55aa64243b859729b2d0816b42b17e3` |

## 来源

<a id="cite-1"></a>

### [cite:1] P01 — Agent composition and production wiring

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/agent.go`；总行数：1028。
- SHA-256：`1c1bc7c46df656731c2966ee428851d68a09eb7df1f514d9d65e05360371267d`。
- 摘录行范围：[320–454](../../../apps/station/app/subserver/agent/agent.go#L320-L454)、[518–609](../../../apps/station/app/subserver/agent/agent.go#L518-L609)。

<a id="cite-2"></a>

### [cite:2] P02 — Agent definition

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/domain/agent.go`；总行数：61。
- SHA-256：`dadd1abc22897f4dad7b5f000995f17d2b5cf0234dd0d98099d2b0933dbbc6be`。
- 摘录行范围：[1–61](../../../apps/station/app/subserver/agent/domain/agent.go#L1-L61)。

<a id="cite-3"></a>

### [cite:3] P03 — Native runtime admission

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/runtime_admission_service.go`；总行数：899。
- SHA-256：`8e7bc64355a69046e61bf94716f02755fe567c6b1b71fe27b35fda6ce2148903`。
- 摘录行范围：[45–79](../../../apps/station/app/subserver/agent/service/runtime_admission_service.go#L45-L79)、[603–675](../../../apps/station/app/subserver/agent/service/runtime_admission_service.go#L603-L675)。

<a id="cite-4"></a>

### [cite:4] P04 — Turn loop and error recovery

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/turn_service.go`；总行数：8457。
- SHA-256：`01e36abfe4b6f71312f3a0f961aa844e7997ad11f22fdd7368946acecd34df84`。
- 摘录行范围：[1843–1899](../../../apps/station/app/subserver/agent/service/turn_service.go#L1843-L1899)、[3270–3390](../../../apps/station/app/subserver/agent/service/turn_service.go#L3270-L3390)、[3800–3915](../../../apps/station/app/subserver/agent/service/turn_service.go#L3800-L3915)、[4665–4701](../../../apps/station/app/subserver/agent/service/turn_service.go#L4665-L4701)。

<a id="cite-5"></a>

### [cite:5] P05 — Production tool registry

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/tool_registry_service.go`；总行数：714。
- SHA-256：`de4b98972622c83bca9da09d925bb1c8b116bc89dfda857bfed26cbf9abdaedd`。
- 摘录行范围：[24–159](../../../apps/station/app/subserver/agent/service/tool_registry_service.go#L24-L159)。

<a id="cite-6"></a>

### [cite:6] P06 — Context compression algorithm

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/compression_service.go`；总行数：308。
- SHA-256：`b31845416f59fa57a5f9b45caa3175d23d1bf6a9cdcf2e81afe4adb6cdf86ea0`。
- 摘录行范围：[30–70](../../../apps/station/app/subserver/agent/service/compression_service.go#L30-L70)、[133–214](../../../apps/station/app/subserver/agent/service/compression_service.go#L133-L214)。

<a id="cite-7"></a>

### [cite:7] P07 — Compression application and history reload

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/turn_service.go`；总行数：8457。
- SHA-256：`01e36abfe4b6f71312f3a0f961aa844e7997ad11f22fdd7368946acecd34df84`。
- 摘录行范围：[2255–2380](../../../apps/station/app/subserver/agent/service/turn_service.go#L2255-L2380)、[6863–6923](../../../apps/station/app/subserver/agent/service/turn_service.go#L6863-L6923)。

<a id="cite-8"></a>

### [cite:8] P08 — Durable root ChatTask and restart contract

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/chat_task_service.go`；总行数：1277。
- SHA-256：`ebd50b58a3f153c76ce32ea9cad91ebb4efe2ff76b1313c4e003dc5504f72166`。
- 摘录行范围：[1–47](../../../apps/station/app/subserver/agent/service/chat_task_service.go#L1-L47)、[97–150](../../../apps/station/app/subserver/agent/service/chat_task_service.go#L97-L150)。

<a id="cite-9"></a>

### [cite:9] P09 — Turn queue and amendments

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/turn_admission_service.go`；总行数：1377。
- SHA-256：`41e1bc2d3367073229b2d42a09000a46d54223a35f07a2180728df010b5f3f8c`。
- 摘录行范围：[23–48](../../../apps/station/app/subserver/agent/service/turn_admission_service.go#L23-L48)、[345–450](../../../apps/station/app/subserver/agent/service/turn_admission_service.go#L345-L450)。

<a id="cite-10"></a>

### [cite:10] P10 — Distinct manual task cards

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`model/domain/agent/task.proto`；总行数：92。
- SHA-256：`81b549c35cfc304e2e346743857493d3f9b5f030fad9ab24060941186f6780d2`。
- 摘录行范围：[1–63](../../../model/domain/agent/task.proto#L1-L63)。

<a id="cite-11"></a>

### [cite:11] P11 — Multi-agent orchestration recovery

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/orchestration_service.go`；总行数：5987。
- SHA-256：`4ebad6fc3c9eae6494d3eb6f7c68a115f772236ba8159941eb78fda0fdcd2d5e`。
- 摘录行范围：[406–451](../../../apps/station/app/subserver/agent/service/orchestration_service.go#L406-L451)。

<a id="cite-12"></a>

### [cite:12] P12 — Delegated child loop

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/turn_service.go`；总行数：8457。
- SHA-256：`01e36abfe4b6f71312f3a0f961aa844e7997ad11f22fdd7368946acecd34df84`。
- 摘录行范围：[6281–6404](../../../apps/station/app/subserver/agent/service/turn_service.go#L6281-L6404)。

<a id="cite-13"></a>

### [cite:13] P13 — Delegation concurrency and restrictions

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/delegation_service.go`；总行数：255。
- SHA-256：`4da5c69e6315e1ec6a81dcf55738f717645d3e049e272b89bee6969710c078cc`。
- 摘录行范围：[1–114](../../../apps/station/app/subserver/agent/service/delegation_service.go#L1-L114)、[142–169](../../../apps/station/app/subserver/agent/service/delegation_service.go#L142-L169)、[222–249](../../../apps/station/app/subserver/agent/service/delegation_service.go#L222-L249)。

<a id="cite-14"></a>

### [cite:14] P14 — Actual local file and shell tools

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/desktop/src-tauri/src/application/tools/mod.rs`；总行数：1669。
- SHA-256：`153189ea6b5488b9a8035c098dc8b7ad1c23e9a7482f9287134622a7ba5dd15b`。
- 摘录行范围：[55–107](../../../apps/desktop/src-tauri/src/application/tools/mod.rs#L55-L107)、[820–979](../../../apps/desktop/src-tauri/src/application/tools/mod.rs#L820-L979)。

<a id="cite-15"></a>

### [cite:15] P15 — Full Access approval convergence

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/desktop/src/components/composer/WorkspaceSelector.tsx`；总行数：548。
- SHA-256：`4bb80c54796e22d3a8e8d289f0593a6aa79ddc8a3c16ff617976ee595cb7e8b9`。
- 摘录行范围：[116–164](../../../apps/desktop/src/components/composer/WorkspaceSelector.tsx#L116-L164)。

<a id="cite-16"></a>

### [cite:16] P16 — Browser model-callable bridge

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/desktop/src-tauri/src/application/browser/agent_tools.rs`；总行数：346。
- SHA-256：`c9c579918aa502f2487e9667a98518ea06e3050f49ff33914a39bfb2d5a280d9`。
- 摘录行范围：[1–169](../../../apps/desktop/src-tauri/src/application/browser/agent_tools.rs#L1-L169)。

<a id="cite-17"></a>

### [cite:17] P17 — Real CDP browser and human control

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/desktop/src-tauri/src/application/browser/mod.rs`；总行数：1341。
- SHA-256：`0999d335fc1273e45314a57bf4ab6583ae69b5844096bcbd4cd3fe5f3635f34a`。
- 摘录行范围：[1–120](../../../apps/desktop/src-tauri/src/application/browser/mod.rs#L1-L120)。

<a id="cite-18"></a>

### [cite:18] P18 — Browser metadata lifecycle

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/browser_session_service.go`；总行数：429。
- SHA-256：`813349a5584e2c3dd0c48b1b2bb0aa11a7f9e73e85c5c3909c08e746b90bec21`。
- 摘录行范围：[21–126](../../../apps/station/app/subserver/agent/service/browser_session_service.go#L21-L126)。

<a id="cite-19"></a>

### [cite:19] P19 — Terminal metadata and sandbox proxy

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/terminal_session_service.go`；总行数：675。
- SHA-256：`0061b6b96f9bc1d73510fede1d86148c1173a749a08f86741fbf7b1eaf013d66`。
- 摘录行范围：[22–87](../../../apps/station/app/subserver/agent/service/terminal_session_service.go#L22-L87)。

<a id="cite-20"></a>

### [cite:20] P20 — Local capability execution allowlist

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/desktop/src-tauri/src/application/desktop_executor_worker/local_executor.rs`；总行数：662。
- SHA-256：`9b9a3ee40fa20febbe553d02e1bee17e8d89a8864cd58d067520a56e446a561f`。
- 摘录行范围：[1–105](../../../apps/desktop/src-tauri/src/application/desktop_executor_worker/local_executor.rs#L1-L105)、[141–279](../../../apps/desktop/src-tauri/src/application/desktop_executor_worker/local_executor.rs#L141-L279)。

<a id="cite-21"></a>

### [cite:21] P21 — Device durable side-effect receipt ledger

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/desktop/src-tauri/src/application/desktop_executor_worker/receipt_ledger.rs`；总行数：769。
- SHA-256：`9e164a2d79b15d2c8be6a58f183bf66c5912e416f45b3047990f66ae0142273b`。
- 摘录行范围：[12–108](../../../apps/desktop/src-tauri/src/application/desktop_executor_worker/receipt_ledger.rs#L12-L108)。

<a id="cite-22"></a>

### [cite:22] P22 — Governed receipt recovery

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/receipt_recovery_service.go`；总行数：273。
- SHA-256：`ba77591a2ad7c09ccd778845debcb66b615041623f0ad83e13656ff6ba293b9d`。
- 摘录行范围：[20–80](../../../apps/station/app/subserver/agent/service/receipt_recovery_service.go#L20-L80)。

<a id="cite-23"></a>

### [cite:23] P23 — Station MCP runtime

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/mcp_runtime.go`；总行数：413。
- SHA-256：`6f15d0f9e97506328d57adcdff0669cde7431aeb877e9d46ead79aac39eea744`。
- 摘录行范围：[22–82](../../../apps/station/app/subserver/agent/service/mcp_runtime.go#L22-L82)、[112–163](../../../apps/station/app/subserver/agent/service/mcp_runtime.go#L112-L163)、[207–278](../../../apps/station/app/subserver/agent/service/mcp_runtime.go#L207-L278)。

<a id="cite-24"></a>

### [cite:24] P24 — Revisioned MCP owner and dispatch

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/mcp_server_service.go`；总行数：1136。
- SHA-256：`a2f398100743e6fb5b239e8385384930cbbd79529210589861601a7d5fb34ff9`。
- 摘录行范围：[55–112](../../../apps/station/app/subserver/agent/service/mcp_server_service.go#L55-L112)、[616–669](../../../apps/station/app/subserver/agent/service/mcp_server_service.go#L616-L669)。

<a id="cite-25"></a>

### [cite:25] P25 — Client MCP runtime

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/desktop/src-tauri/src/application/mcp/mod.rs`；总行数：1900。
- SHA-256：`9b0d273f1d6d109cea823e92658f6e16faaf7842663448a9165b0fd34e0f747c`。
- 摘录行范围：[1116–1178](../../../apps/desktop/src-tauri/src/application/mcp/mod.rs#L1116-L1178)、[1255–1300](../../../apps/desktop/src-tauri/src/application/mcp/mod.rs#L1255-L1300)。

<a id="cite-26"></a>

### [cite:26] P26 — Legacy static and HTTP plugins

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/desktop/src-tauri/src/application/plugins/mod.rs`；总行数：764。
- SHA-256：`86386c4ffeb5f0c0fe18ca84515b77b9e545c9bb09c5cbca9a31f73358b36748`。
- 摘录行范围：[14–56](../../../apps/desktop/src-tauri/src/application/plugins/mod.rs#L14-L56)、[217–303](../../../apps/desktop/src-tauri/src/application/plugins/mod.rs#L217-L303)。

<a id="cite-27"></a>

### [cite:27] P27 — Managed skill lifecycle

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/skill_service.go`；总行数：1108。
- SHA-256：`765ccd3f27198564eb05f82b44f97e1d6f46c40be3af411316e13a7cdbc91f0b`。
- 摘录行范围：[63–107](../../../apps/station/app/subserver/agent/service/skill_service.go#L63-L107)、[194–267](../../../apps/station/app/subserver/agent/service/skill_service.go#L194-L267)、[330–357](../../../apps/station/app/subserver/agent/service/skill_service.go#L330-L357)。

<a id="cite-28"></a>

### [cite:28] P28 — Immutable skill resources

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/skill_resource_service.go`；总行数：282。
- SHA-256：`e430997eb1071127981456dea534df44f04ff652b2b56550b3e7cbd0290c1118`。
- 摘录行范围：[22–130](../../../apps/station/app/subserver/agent/service/skill_resource_service.go#L22-L130)。

<a id="cite-29"></a>

### [cite:29] P29 — Governed prompt assembly

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/prompt_assembly_service.go`；总行数：749。
- SHA-256：`46c747f9fc12c1ff4deb06d176692697559f125cda439011c0f341071e355c8f`。
- 摘录行范围：[21–50](../../../apps/station/app/subserver/agent/service/prompt_assembly_service.go#L21-L50)、[191–248](../../../apps/station/app/subserver/agent/service/prompt_assembly_service.go#L191-L248)、[295–320](../../../apps/station/app/subserver/agent/service/prompt_assembly_service.go#L295-L320)、[507–539](../../../apps/station/app/subserver/agent/service/prompt_assembly_service.go#L507-L539)。

<a id="cite-30"></a>

### [cite:30] P30 — Memory state and relevant retrieval

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/memory_service.go`；总行数：2010。
- SHA-256：`d8c806507202dedd63b1a9e52e19a080abb94d994db15e3d54c5de0365fd2c62`。
- 摘录行范围：[146–182](../../../apps/station/app/subserver/agent/service/memory_service.go#L146-L182)、[548–612](../../../apps/station/app/subserver/agent/service/memory_service.go#L548-L612)、[944–973](../../../apps/station/app/subserver/agent/service/memory_service.go#L944-L973)、[1383–1435](../../../apps/station/app/subserver/agent/service/memory_service.go#L1383-L1435)。

<a id="cite-31"></a>

### [cite:31] P31 — Hash fallback versus semantic embedding

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/memory_embedding.go`；总行数：315。
- SHA-256：`470e42324a133a77d5e5a409960e4aac34600a936c167cd04bcbfafb23a7bf10`。
- 摘录行范围：[19–110](../../../apps/station/app/subserver/agent/service/memory_embedding.go#L19-L110)。

<a id="cite-32"></a>

### [cite:32] P32 — Background memory and skill learning

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/review_service.go`；总行数：613。
- SHA-256：`b1496162ab8ab7b263eba9679fa4ba49732b6b79f2427205d3fff21d139ca079`。
- 摘录行范围：[34–111](../../../apps/station/app/subserver/agent/service/review_service.go#L34-L111)。

<a id="cite-33"></a>

### [cite:33] P33 — Narrow memory-provider lifecycle hook interface

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/domain/memory_provider.go`；总行数：63。
- SHA-256：`820ebbbc4761d4604f471db69b0fab52cf13bde292b18a86000605cc2bdd317c`。
- 摘录行范围：[11–54](../../../apps/station/app/subserver/agent/domain/memory_provider.go#L11-L54)。

<a id="cite-34"></a>

### [cite:34] P34 — Clarification tool

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/clarification.go`；总行数：56。
- SHA-256：`89101d83423d8f97be9d68e16bde3dabdd4d356bd103019efd2124007339ddd9`。
- 摘录行范围：[13–55](../../../apps/station/app/subserver/agent/service/clarification.go#L13-L55)。

<a id="cite-35"></a>

### [cite:35] P35 — Persisted conversational checklist

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/todo_tool.go`；总行数：315。
- SHA-256：`30e72d12274a796a8a45d4f4529d2a1def1bc7db848516c2f74651d2c05d9369`。
- 摘录行范围：[21–126](../../../apps/station/app/subserver/agent/service/todo_tool.go#L21-L126)。

<a id="cite-36"></a>

### [cite:36] P36 — Static workbench panel catalog

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/desktop/src/components/agent/workbench/workbenchTools.ts`；总行数：66。
- SHA-256：`6a99bdf24528267e31f0dc08c305c9ff6d30b3e3505746c64aa3fbe58312bbbb`。
- 摘录行范围：[24–66](../../../apps/desktop/src/components/agent/workbench/workbenchTools.ts#L24-L66)。

<a id="cite-37"></a>

### [cite:37] P37 — Specialized tool-card UI

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/desktop/src/components/messages/ToolCallCard.tsx`；总行数：945。
- SHA-256：`b50ddf0eda8311a0eaa87e5cca1d5a93f83bfdb6b87e1b1df6c085cdcbb1025d`。
- 摘录行范围：[630–647](../../../apps/desktop/src/components/messages/ToolCallCard.tsx#L630-L647)。

<a id="cite-38"></a>

### [cite:38] P38 — Public web fetch

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/web_fetch_tool.go`；总行数：236。
- SHA-256：`3cdeb240c82e4412e911ac1871bde3b9b48808c145b9d7f56cfae85cccd628e7`。
- 摘录行范围：[19–65](../../../apps/station/app/subserver/agent/service/web_fetch_tool.go#L19-L65)、[139–218](../../../apps/station/app/subserver/agent/service/web_fetch_tool.go#L139-L218)。

<a id="cite-39"></a>

### [cite:39] P39 — Provider protocol dispatch and native Anthropic gap

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/provider_service.go`；总行数：2463。
- SHA-256：`d4279f5cc2a87d5fccd28b6c8af4bae8539095b734d58946f32fc2a03c6592b6`。
- 摘录行范围：[554–644](../../../apps/station/app/subserver/agent/service/provider_service.go#L554-L644)、[1653–1710](../../../apps/station/app/subserver/agent/service/provider_service.go#L1653-L1710)。

<a id="cite-40"></a>

### [cite:40] P40 — Declared per-provider capabilities

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/catalog/providers.default.yaml`；总行数：338。
- SHA-256：`898ed962e67ef0226f2c140e5938405bfdbd751b769bcdbcc564547a83d4e210`。
- 摘录行范围：[1–94](../../../apps/station/app/subserver/agent/catalog/providers.default.yaml#L1-L94)。

<a id="cite-41"></a>

### [cite:41] P41 — External agent adapter availability

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/external_runtime_service.go`；总行数：639。
- SHA-256：`f5ed3f0d975bf824c2969dea24953fe6a9f68f878f50965f45705599dcda44d1`。
- 摘录行范围：[71–159](../../../apps/station/app/subserver/agent/service/external_runtime_service.go#L71-L159)。

<a id="cite-42"></a>

### [cite:42] P42 — External engine event normalization

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/externalruntime/protocol.go`；总行数：207。
- SHA-256：`0f3fa8ca491856136fc95a846c5ba8eaf8f00a1b4bc812d96cfb200cd02c5753`。
- 摘录行范围：[9–84](../../../apps/station/app/subserver/agent/service/externalruntime/protocol.go#L9-L84)。

<a id="cite-43"></a>

### [cite:43] P43 — Persisted native evaluation aggregate

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/evaluation_service.go`；总行数：1459。
- SHA-256：`9d7e8f9518de6fbea71d49a7e2a73f274ff4c4b355bc6337f23dbf5258c426e0`。
- 摘录行范围：[24–111](../../../apps/station/app/subserver/agent/service/evaluation_service.go#L24-L111)。

<a id="cite-44"></a>

### [cite:44] P44 — Exact-source turn diagnostics

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/turn_evidence_service.go`；总行数：635。
- SHA-256：`77f568f1e69350b45b16dddcea31b0799b22a9c634f2e0e65ac1e5200738c5ea`。
- 摘录行范围：[23–102](../../../apps/station/app/subserver/agent/service/turn_evidence_service.go#L23-L102)。

<a id="cite-45"></a>

### [cite:45] P45 — Artifact versions and check origin

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`model/domain/agent/agent.proto`；总行数：2223。
- SHA-256：`79dbc599fd78efdbf2a81f3db8c82d86fcdd9b351938081d28f4d5cdeb83b7b1`。
- 摘录行范围：[43–58](../../../model/domain/agent/agent.proto#L43-L58)、[111–174](../../../model/domain/agent/agent.proto#L111-L174)。

<a id="cite-46"></a>

### [cite:46] P46 — Scheduled jobs share turn admission

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/scheduled_job_service.go`；总行数：1099。
- SHA-256：`821fa5353ead9007bed9000c15a9cbf87076b6dd18c35ac6e96f35e59e9999cf`。
- 摘录行范围：[21–73](../../../apps/station/app/subserver/agent/service/scheduled_job_service.go#L21-L73)。

<a id="cite-47"></a>

### [cite:47] P47 — Provisioned sandbox tool runner

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/sandbox/tool_runner.go`；总行数：340。
- SHA-256：`502135701aac5d5e9cbc558d46d66df2470ba9e3e79fa4ceab182a7c89ffcd68`。
- 摘录行范围：[15–121](../../../apps/station/app/subserver/agent/service/sandbox/tool_runner.go#L15-L121)。

<a id="cite-48"></a>

### [cite:48] P48 — A2A remains draft design

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`docs/architecture/domains/agent/a2a/README.md`；总行数：98。
- SHA-256：`eea53a772d806a7acc7de837bb1cbaeeae775ce29e845728b49eeb7333dd18bc`。
- 摘录行范围：[1–50](../../../docs/architecture/domains/agent/a2a/README.md#L1-L50)。

<a id="cite-49"></a>

### [cite:49] P49 — Cross-session keyword search scope

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/session_search_service.go`；总行数：256。
- SHA-256：`941d6532c939c5a2c0f27dbc1cdb1278b45078cc7fcd58b9c417a46576267079`。
- 摘录行范围：[18–88](../../../apps/station/app/subserver/agent/service/session_search_service.go#L18-L88)。

<a id="cite-50"></a>

### [cite:50] P50 — Skills guard pattern checks

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/skills_guard_service.go`；总行数：376。
- SHA-256：`aa79d4fb3a1a482b252c546297e5a6f03b1b3d5457f083602e65ef9555de2806`。
- 摘录行范围：[17–79](../../../apps/station/app/subserver/agent/service/skills_guard_service.go#L17-L79)。

<a id="cite-51"></a>

### [cite:51] P51 — Frozen runtime authority

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/runtime_authority_service.go`；总行数：1054。
- SHA-256：`6d5756110f51365afa601bb95c62bd1912156ad3a449c7c671c45041f7be532f`。
- 摘录行范围：[93–126](../../../apps/station/app/subserver/agent/service/runtime_authority_service.go#L93-L126)。

<a id="cite-52"></a>

### [cite:52] P52 — Portable agent package import and export

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/agent_package_service.go`；总行数：842。
- SHA-256：`5a9c783f4fd6682bb39243ad98cfde5b89b22b5d3d0ac26f77763032e26b289f`。
- 摘录行范围：[26–155](../../../apps/station/app/subserver/agent/service/agent_package_service.go#L26-L155)。

<a id="cite-53"></a>

### [cite:53] P53 — Actor-owned and shared agent CRUD

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/agent_service.go`；总行数：595。
- SHA-256：`6d05bc938654bd40684875b12acc48c3ebd965fc4ce77be62149521c9070e8b0`。
- 摘录行范围：[36–127](../../../apps/station/app/subserver/agent/service/agent_service.go#L36-L127)。

<a id="cite-54"></a>

### [cite:54] P54 — Conversation deletion and external cleanup fences

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/conversation_deletion_service.go`；总行数：235。
- SHA-256：`dc9241b31f79e1d54723c05773b5199af3cfc555783c982ef9c8d618631542c6`。
- 摘录行范围：[19–121](../../../apps/station/app/subserver/agent/service/conversation_deletion_service.go#L19-L121)。

<a id="cite-55"></a>

### [cite:55] P55 — Provider tool conformance tests

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/provider_tool_test.go`；总行数：359。
- SHA-256：`4b10daba7ba1613a7ef39600bbeb442cb670d476fce064d9b7ab983d71f2447e`。
- 摘录行范围：[12–69](../../../apps/station/app/subserver/agent/service/provider_tool_test.go#L12-L69)。

<a id="cite-56"></a>

### [cite:56] P56 — Chat task recovery tests

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/chat_task_recovery_test.go`；总行数：778。
- SHA-256：`1ec3f2a5145bc86bd5464cb8e828001ea66117ca7a6b843e0a588a4b40916bb6`。
- 摘录行范围：[1–115](../../../apps/station/app/subserver/agent/service/chat_task_recovery_test.go#L1-L115)。

<a id="cite-57"></a>

### [cite:57] P57 — Memory lifecycle tests

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/memory_lifecycle_test.go`；总行数：321。
- SHA-256：`e7b3b9e488495b9c92832b0464b5d4fc54b3b68b79e006db6d2d3dff7866d827`。
- 摘录行范围：[1–100](../../../apps/station/app/subserver/agent/service/memory_lifecycle_test.go#L1-L100)。

<a id="cite-58"></a>

### [cite:58] O01 — Agent transform registry

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/agent.ts`；总行数：115。
- SHA-256：`cae29f26087f32183b9a7bc62b7738daf8f48df36703ec60064c3bd7a0968024`。
- 摘录行范围：[24–108](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/agent.ts#L24-L108)。

<a id="cite-59"></a>

### [cite:59] O02 — Agent contract and default permission rules

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/schema/src/agent.ts`；总行数：59。
- SHA-256：`2438abf1f8bbcc8ebad533b81035d739db4117b9df739a906d0113e851c0737e`。
- 摘录行范围：[25–59](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/schema/src/agent.ts#L25-L59)。

<a id="cite-60"></a>

### [cite:60] O03 — Builtin Build General Explore agents

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/plugin/agent.ts`；总行数：119。
- SHA-256：`7581c231cf4d9436a348390daa9022b029ad3b5ab231a9c513a704fbd51c253a`。
- 摘录行范围：[61–119](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/plugin/agent.ts#L61-L119)。

<a id="cite-61"></a>

### [cite:61] O04 — Plan-mode implementation through hooks

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/plugin/plan.ts`；总行数：116。
- SHA-256：`11c8cf10c3043286dd3823ba666ff4ab9f584fc2dcd01b525493c82356aec065`。
- 摘录行范围：[1–102](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/plugin/plan.ts#L1-L102)。

<a id="cite-62"></a>

### [cite:62] O05 — Serial per-session coordinator

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/session/run-coordinator.ts`；总行数：198。
- SHA-256：`27c5bc687b216fe6e8591ed152abf700a67b294ede82c3703c067972794a31d9`。
- 摘录行范围：[6–79](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/session/run-coordinator.ts#L6-L79)、[130–170](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/session/run-coordinator.ts#L130-L170)。

<a id="cite-63"></a>

### [cite:63] O06 — Parallel tool fibers and step outcomes

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/session/runner/step.ts`；总行数：401。
- SHA-256：`0a0cc4ee22b0c732e8810ad79dd03cdce3f637e5a7d05e6ae41e0f6d69bb7462`。
- 摘录行范围：[30–65](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/session/runner/step.ts#L30-L65)、[78–165](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/session/runner/step.ts#L78-L165)。

<a id="cite-64"></a>

### [cite:64] O07 — Durable restart and at-least-once semantics

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/session/execution/restart.ts`；总行数：497。
- SHA-256：`0a78168af96f8253567edc88938dd2476625abfe75ca901e4927469a047a7cbc`。
- 摘录行范围：[25–74](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/session/execution/restart.ts#L25-L74)、[92–129](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/session/execution/restart.ts#L92-L129)、[201–282](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/session/execution/restart.ts#L201-L282)。

<a id="cite-65"></a>

### [cite:65] O08 — Persistent queue and steering

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/session/inbox.ts`；总行数：625。
- SHA-256：`98adf0f19cb049450b2ce6af15cee0f3e13b268d379a77a0431addbe0d30e98e`。
- 摘录行范围：[51–67](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/session/inbox.ts#L51-L67)、[561–593](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/session/inbox.ts#L561-L593)。

<a id="cite-66"></a>

### [cite:66] O09 — Long-running goal via idle hook

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/plugin/goal.ts`；总行数：493。
- SHA-256：`158c3721a9ad3974a0add78ee4c7cdf69a2b0fd75d7cee3dfff96b555ed8dbfc`。
- 摘录行范围：[14–85](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/plugin/goal.ts#L14-L85)、[139–212](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/plugin/goal.ts#L139-L212)。

<a id="cite-67"></a>

### [cite:67] O10 — Goal state persistence

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/schema/src/goal.ts`；总行数：46。
- SHA-256：`b2887dc1169f1f16b7b883d9e2a12513c493ae6830dd21ca3aa229c6c0453d37`。
- 摘录行范围：[7–46](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/schema/src/goal.ts#L7-L46)。

<a id="cite-68"></a>

### [cite:68] O11 — Provider retry policy

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/model-retry.ts`；总行数：134。
- SHA-256：`346b6116cea6aaa0d3aaf569e054f0f2dba2fd10351741820d76921fa0ab6ad9`。
- 摘录行范围：[11–110](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/model-retry.ts#L11-L110)。

<a id="cite-69"></a>

### [cite:69] O12 — Native provider adapter registry

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/provider.ts`；总行数：553。
- SHA-256：`39869059555020a934b55479da00ce86425089e5b22b33587e57946ac08ccffb`。
- 摘录行范围：[26–54](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/provider.ts#L26-L54)、[92–133](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/provider.ts#L92-L133)。

<a id="cite-70"></a>

### [cite:70] O13 — Dynamic request and runtime hook contract

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/plugin/src/effect/session.ts`；总行数：239。
- SHA-256：`01690dfdd9565eba46ebfd0ce22109665bea2790ea78a4bde5cc43f60970988a`。
- 摘录行范围：[20–107](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/plugin/src/effect/session.ts#L20-L107)、[184–217](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/plugin/src/effect/session.ts#L184-L217)。

<a id="cite-71"></a>

### [cite:71] O14 — Background and native compaction

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/session/compaction.ts`；总行数：1274。
- SHA-256：`b5d8d43a4c0b00a74ae6b0779d38908eee5156be8bb2ce402aa861b9af98df8e`。
- 摘录行范围：[41–118](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/session/compaction.ts#L41-L118)、[130–170](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/session/compaction.ts#L130-L170)。

<a id="cite-72"></a>

### [cite:72] O15 — Persistent compaction boundaries

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/session/history.ts`；总行数：405。
- SHA-256：`e7eebb1a00f48889eb35907a9d8f2080e3ac09b7d0365b50d0450abffd004213`。
- 摘录行范围：[27–95](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/session/history.ts#L27-L95)。

<a id="cite-73"></a>

### [cite:73] O16 — Maximum-step graceful summary

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/session/runner/max-steps.ts`；总行数：16。
- SHA-256：`02393226c3446c7df0ef22af4ab231cacb4653d70e295f4c59089e109131b4e8`。
- 摘录行范围：[1–16](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/session/runner/max-steps.ts#L1-L16)。

<a id="cite-74"></a>

### [cite:74] O17 — Tool registry and actual before/after hooks

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/tool.ts`；总行数：430。
- SHA-256：`a1e3b691301a137a211059538a6360e8d4548c13493c40174141fe8c16733357`。
- 摘录行范围：[37–97](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/tool.ts#L37-L97)、[132–176](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/tool.ts#L132-L176)。

<a id="cite-75"></a>

### [cite:75] O18 — Confined Code Mode tool program

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/codemode/tool.ts`；总行数：450。
- SHA-256：`950eef7a5aa948a984e3428038a17ecc2bc2dd5a67949e5a3485b5805a6f82c6`。
- 摘录行范围：[79–107](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/codemode/tool.ts#L79-L107)、[126–153](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/codemode/tool.ts#L126-L153)。

<a id="cite-76"></a>

### [cite:76] O19 — Progressive tool catalog

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/codemode/catalog.ts`；总行数：171。
- SHA-256：`0932ae8c45861e7ccfbf52ffabc3f2102114736df7c4e6e9dfe9d475114a2c29`。
- 摘录行范围：[39–118](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/codemode/catalog.ts#L39-L118)。

<a id="cite-77"></a>

### [cite:77] O20 — Real shell with background notifications

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/tool/plugin/shell.ts`；总行数：496。
- SHA-256：`f9a780c13fd3ed6d1e33e06e12cf945f65a4c72b7cb8ef9218be456bba6673b5`。
- 摘录行范围：[23–79](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/tool/plugin/shell.ts#L23-L79)、[99–119](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/tool/plugin/shell.ts#L99-L119)。

<a id="cite-78"></a>

### [cite:78] O21 — Process daemon persistent PTY

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/persistent-pty/index.ts`；总行数：661。
- SHA-256：`c56b06f9b772976d9145c060521cf630884ba1071d5fd2c4fde8da956dea20dc`。
- 摘录行范围：[34–109](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/persistent-pty/index.ts#L34-L109)。

<a id="cite-79"></a>

### [cite:79] O22 — Background child sessions and depth bound

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/tool/plugin/subagent.ts`；总行数：276。
- SHA-256：`56b02b373dc25963e1df700d8786879b4114542e1dbd192d6fe8a790c30812e8`。
- 摘录行范围：[17–77](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/tool/plugin/subagent.ts#L17-L77)、[112–142](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/tool/plugin/subagent.ts#L112-L142)。

<a id="cite-80"></a>

### [cite:80] O23 — Skill registry and resource loading

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/skill.ts`；总行数：184。
- SHA-256：`5c39b93c2d92a5cff0c58062c01c3a6406b9337084d500c6bb76e27a8b621bfc`。
- 摘录行范围：[34–91](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/skill.ts#L34-L91)、[99–161](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/skill.ts#L99-L161)。

<a id="cite-81"></a>

### [cite:81] O24 — Skill network discovery

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/skill/discovery.ts`；总行数：205。
- SHA-256：`af2ab2812dcefa131d3d6986d17a3e302892792d1d9a979578eaf72f31e1d115`。
- 摘录行范围：[16–61](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/skill/discovery.ts#L16-L61)、[95–144](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/skill/discovery.ts#L95-L144)。

<a id="cite-82"></a>

### [cite:82] O25 — Public extension context

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/plugin/src/promise/plugin.ts`；总行数：71。
- SHA-256：`b408afd829def2965aa0fff57b5136803f82e90bf1239f8d70a587f9985bfd08`。
- 摘录行范围：[27–71](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/plugin/src/promise/plugin.ts#L27-L71)。

<a id="cite-83"></a>

### [cite:83] O26 — Hooks ownership and sequencing

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/plugin/hooks.ts`；总行数：108。
- SHA-256：`2e475ccada7437c648d81c16403671deeb2de74517e4b05a397c5c2513cbbe48`。
- 摘录行范围：[15–45](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/plugin/hooks.ts#L15-L45)、[65–99](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/plugin/hooks.ts#L65-L99)。

<a id="cite-84"></a>

### [cite:84] O27 — Plugin sources and fingerprinted hot reload

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/plugin/src/source.ts`；总行数：66。
- SHA-256：`e66e051e49e3144f3b13979b9651c88280b30a8bc59c365aca6dac72327ec198`。
- 摘录行范围：[7–65](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/plugin/src/source.ts#L7-L65)。

<a id="cite-85"></a>

### [cite:85] O28 — Plugin failure lifecycle and activation

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/plugin.ts`；总行数：320。
- SHA-256：`4a4608df439bfd3fd1f548b283282e3fc2994ffe1c09c54aaadde61208cb0b08`。
- 摘录行范围：[18–33](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/plugin.ts#L18-L33)、[135–161](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/plugin.ts#L135-L161)、[257–274](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/plugin.ts#L257-L274)。

<a id="cite-86"></a>

### [cite:86] O29 — MCP persistent connection pool

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/mcp/pool.ts`；总行数：385。
- SHA-256：`75a1036c51f78ac227805ac7867886f3827ffd7cdc1c5e3c9a82ec78b2f6aa58`。
- 摘录行范围：[33–100](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/mcp/pool.ts#L33-L100)。

<a id="cite-87"></a>

### [cite:87] O30 — MCP full client capability surface

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/mcp/client.ts`；总行数：834。
- SHA-256：`371a14ca31ee0b2f4d3142b3161e082df7f1bf42c611350e0281da081bec49ae`。
- 摘录行范围：[3–48](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/mcp/client.ts#L3-L48)、[158–209](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/mcp/client.ts#L158-L209)。

<a id="cite-88"></a>

### [cite:88] O31 — MCP tool schema and dynamic registry updates

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/tool/mcp.ts`；总行数：177。
- SHA-256：`eead09dddf29082187cc293e63510b578b568d0cc489fd5a6f366cac51e3ca34`。
- 摘录行范围：[47–150](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/tool/mcp.ts#L47-L150)。

<a id="cite-89"></a>

### [cite:89] O32 — Browser schema and advanced operations

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/plugin-browser/src/rpc.ts`；总行数：569。
- SHA-256：`1613079f3d679a5ee9548ccf1e95d10ff652054858f4358ed20253b88804bb6d`。
- 摘录行范围：[155–244](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/plugin-browser/src/rpc.ts#L155-L244)、[313–355](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/plugin-browser/src/rpc.ts#L313-L355)、[477–520](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/plugin-browser/src/rpc.ts#L477-L520)。

<a id="cite-90"></a>

### [cite:90] O33 — Browser captures sent as model image content

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/plugin-browser/src/tools.ts`；总行数：136。
- SHA-256：`84d56eb2e9d32597d0c9c0b710164eb2d07f2f26b54c58b219cbe2db631db30c`。
- 摘录行范围：[99–118](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/plugin-browser/src/tools.ts#L99-L118)。

<a id="cite-91"></a>

### [cite:91] O34 — Real desktop CDP execution

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/gui-plugins/src/browser/chromium.ts`；总行数：1809。
- SHA-256：`e223c0970e54d81ad6c37e3e6bf93c8804a772503d7df64b8fb48765e63d3b72`。
- 摘录行范围：[775–813](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/gui-plugins/src/browser/chromium.ts#L775-L813)、[960–1019](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/gui-plugins/src/browser/chromium.ts#L960-L1019)。

<a id="cite-92"></a>

### [cite:92] O35 — General structured form service

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/form.ts`；总行数：370。
- SHA-256：`1a4b38c335f594071b9127cecfbd1dea435eea5a2e84c10b8eee8d2b1ff5d579`。
- 摘录行范围：[74–115](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/form.ts#L74-L115)。

<a id="cite-93"></a>

### [cite:93] O36 — Multiple user questions and free-form answers

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/tool/plugin/question.ts`；总行数：130。
- SHA-256：`c9aaab8329bb4104186043b7872f56c03116d39739ee76c0818bde1b5d338199`。
- 摘录行范围：[25–38](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/tool/plugin/question.ts#L25-L38)、[68–115](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/tool/plugin/question.ts#L68-L115)。

<a id="cite-94"></a>

### [cite:94] O37 — Conversation todo tool

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/tool/plugin/todo.ts`；总行数：83。
- SHA-256：`103a8cb78161dbacef495bcb6a726e4a99ecb8e62c11e07bbd39cff7bcc5e8c2`。
- 摘录行范围：[14–43](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/tool/plugin/todo.ts#L14-L43)、[56–83](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/tool/plugin/todo.ts#L56-L83)。

<a id="cite-95"></a>

### [cite:95] O38 — Public GUI contribution registries

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/gui-plugins/README.md`；总行数：809。
- SHA-256：`8a15fb6284e6753b3bd8aa5fbc604e32e5fe271df690008d2179a78aaa9de555`。
- 摘录行范围：[255–269](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/gui-plugins/README.md#L255-L269)、[474–475](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/gui-plugins/README.md#L474-L475)。

<a id="cite-96"></a>

### [cite:96] O39 — Persisted typed instruction entries

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/session/instruction-entry.ts`；总行数：171。
- SHA-256：`b761199a4b3ea26ff4042b3220db26475d518ec43b18bd5327b79f29dc8c2653`。
- 摘录行范围：[76–118](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/session/instruction-entry.ts#L76-L118)。

<a id="cite-97"></a>

### [cite:97] O40 — File-aware session rollback

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/session/revert.ts`；总行数：112。
- SHA-256：`f26fa15d9267f1559f2aa3a205a29af19061ac04fd3133aef721122e40a2f107`。
- 摘录行范围：[22–84](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/session/revert.ts#L22-L84)。

<a id="cite-98"></a>

### [cite:98] O41 — Permission hard denies precede hooks

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/permission.ts`；总行数：388。
- SHA-256：`fb3c9eb5226761074e9f4f293b215e99a345a232d7fe88a6584667f6a9e48e40`。
- 摘录行范围：[184–210](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/permission.ts#L184-L210)。

<a id="cite-99"></a>

### [cite:99] O42 — Configurable web fetch conversion

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/tool/plugin/webfetch.ts`；总行数：222。
- SHA-256：`7478eda9e61c6839871c4a400089282dae0db57ae1e1810c05e743a672dc6898`。
- 摘录行范围：[16–39](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/tool/plugin/webfetch.ts#L16-L39)、[85–111](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/tool/plugin/webfetch.ts#L85-L111)。

<a id="cite-100"></a>

### [cite:100] O43 — Pluggable web search

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/tool/plugin/websearch.ts`；总行数：195。
- SHA-256：`7417ecb37a2ea9faeccc5fee5f6bf68e552ec83cabc643a5f3dc23e4ffd254a2`。
- 摘录行范围：[14–85](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/tool/plugin/websearch.ts#L14-L85)。

<a id="cite-101"></a>

### [cite:101] O44 — Schedules are opt-in and leader-leased

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/schedule.ts`；总行数：832。
- SHA-256：`3408d4e34d24599504b16d8360356c367c9ce285bf757a41f8be0ca7561836e0`。
- 摘录行范围：[53–111](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/schedule.ts#L53-L111)。

<a id="cite-102"></a>

### [cite:102] O45 — Browser included in builtin activation

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/plugin/internal.ts`；总行数：333。
- SHA-256：`bda724babd81adfd63cf13d349178c614e8bd84641c158b31a45d72a2bfba251`。
- 摘录行范围：[98–104](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/plugin/internal.ts#L98-L104)、[287–296](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/plugin/internal.ts#L287-L296)。

<a id="cite-103"></a>

### [cite:103] O46 — Goal tests

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/test/plugin/goal.test.ts`；总行数：560。
- SHA-256：`bad179fbf890c61330f95fd5ded45d573bc660b5229ee9f52334b489afd28418`。
- 摘录行范围：[58–82](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/test/plugin/goal.test.ts#L58-L82)。

<a id="cite-104"></a>

### [cite:104] O47 — MCP protocol tests

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/test/mcp.test.ts`；总行数：4328。
- SHA-256：`f75877a34d0e196a92c9d7ffc2584a0deb71786a1f652b2fe66f53ca305abaeb`。
- 摘录行范围：[694–706](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/test/mcp.test.ts#L694-L706)、[817–832](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/test/mcp.test.ts#L817-L832)、[1224–1237](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/test/mcp.test.ts#L1224-L1237)。

<a id="cite-105"></a>

### [cite:105] O48 — Runtime-scope environment abstraction

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/src/environment/environment.ts`；总行数：43。
- SHA-256：`65b63f11d6bfa5b85e2bd707de1f6b48b81e64d5af35bbb58d85fcb09ee81053`。
- 摘录行范围：[1–39](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/src/environment/environment.ts#L1-L39)。

<a id="cite-106"></a>

### [cite:106] O49 — Session loop behavioral tests

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/test/session-runner.test.ts`；总行数：7632。
- SHA-256：`62923024b613a2d85c00c32a330814eddac3d5830a20d0c641f6f5ce6dd06653`。
- 摘录行范围：[1–90](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/test/session-runner.test.ts#L1-L90)。

<a id="cite-107"></a>

### [cite:107] O50 — Subagent behavioral tests

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/test/tool-subagent.test.ts`；总行数：1060。
- SHA-256：`2fd51d2f3891c66d8a6d590b456534f621856fd289b7523f0271f931d024f775`。
- 摘录行范围：[224–263](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/test/tool-subagent.test.ts#L224-L263)。

<a id="cite-108"></a>

### [cite:108] O51 — Native compaction tests

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/test/session-native-compaction.test.ts`；总行数：425。
- SHA-256：`44fe5f0bf7a863e5afe4a3ffb6f109c4a5eae1940eb6bbcecd26d09d0c5696a7`。
- 摘录行范围：[1–90](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/test/session-native-compaction.test.ts#L1-L90)。

<a id="cite-109"></a>

### [cite:109] O52 — Shell daemon restart tests

- 仓库：opencode；提交：`024a1462f55aa64243b859729b2d0816b42b17e3`。
- 文件：`packages/core/test/shell-restart.test.ts`；总行数：267。
- SHA-256：`7f5b64b4c6ee9c7d401041c68a1223b73b316ab2524fa9ee8158569d2ac6c72a`。
- 摘录行范围：[1–90](https://github.com/anomalyco/opencode/blob/024a1462f55aa64243b859729b2d0816b42b17e3/packages/core/test/shell-restart.test.ts#L1-L90)。

<a id="cite-110"></a>

### [cite:110] P58 — Durable clarification answer and revision guards

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/service/tool_dispatch_service.go`；总行数：5183。
- SHA-256：`773487f71b6f703f9e8a9c79f7e7050e7d9697f933687d0718ffe166add2ffdb`。
- 摘录行范围：[1527–1598](../../../apps/station/app/subserver/agent/service/tool_dispatch_service.go#L1527-L1598)、[1753–1788](../../../apps/station/app/subserver/agent/service/tool_dispatch_service.go#L1753-L1788)。

<a id="cite-111"></a>

### [cite:111] P59 — Delegation bounds and child capability intersection

- 仓库：Peers-Touch；提交：`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。
- 文件：`apps/station/app/subserver/agent/domain/delegation.go`；总行数：67。
- SHA-256：`757e0fb7d7e6617f8e495e7b4583f62d5f5f5f41ce34e9667cfbc46b9047b7c7`。
- 摘录行范围：[1–67](../../../apps/station/app/subserver/agent/domain/delegation.go#L1-L67)。
