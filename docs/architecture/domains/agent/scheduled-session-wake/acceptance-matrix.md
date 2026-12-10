# 定时唤醒验收矩阵

> Status: accepted contract；具体运行结果另行记录
> Version: v0.2 · 2026-12-08

同一业务 Journey 使用 development 和 acceptance 两种策略。
`agent-scheduler-e2e` 的原入口是
`tooling/acceptance/gates/agent/scheduled_wake_journey.py#run_scheduled_wake`，
运行细胞为 `desktop-linux-native`，接入已核对的远程 Station Profile。
源码和原型检查不能替代原生证据；尚未运行的断言保持 UNPROVEN。

| ID | 必须观察的结果 | 证据层 |
| --- | --- | --- |
| SSW-J1-01 | 原 Composer 提案、原批准卡、批准前零任务、批准后一个任务、参数和原会话相同 | 原生 Journey；幂等重放补源测试 |
| SSW-J1-02 | 原拒绝操作后零任务，原 ToolCall 决定和会话回执保留 | 原生 Journey |
| SSW-J2-01 | 到点生成同会话的新 Turn，实际模型请求及持久化答案；一个 occurrence 一次执行 | 原生 Journey |
| SSW-J2-02 | 原窗口后台 → 当前到点恢复窗口 → 原会话与实际结果可见；通知身份稳定 | 原生 Journey；通知权限拒绝补源测试 |
| SSW-J3-01 | 窗口和 listener 实际消失；Station Turn 终结时刻在关闭区间；重开结果与通知可读 | 原生 Journey |
| SSW-J3-02 | 本机任务关闭期间 pending/device_offline；原设备重开后同一范围、同一队列 Turn 继续 | 原生 Journey；签名范围和撤权补源测试 |
| SSW-J3-03 | 原确认与记录位置来自同一任务绑定，无改派 | 原生呈现与 Station 范围测试 |
| SSW-J3-04 | 超 24h 的原设备等待提示可读、不自动取消 | 呈现测试 |
| SSW-J4-01 | Agent update/cancel 逐次确认，revision 冲突拒绝；取消保留会话和运行历史 | 原生 Journey与源测试 |
| SSW-J4-02 | interval/cron 每次独立 Run，失败不静默禁用 | Station 源测试 |
| SSW-J5-01 | 非法 cron、时间、interval、时区拒绝 | Station 源测试 |
| SSW-J5-02 | 跨 actor / Agent 会话与伪造工具批准拒绝 | Station 源测试 |
| SSW-J5-03 | 原调度 ToolCall 24h ExecutionDeadline 与超期回执；无新审批状态机 | Station 源测试 |
| SSW-J5-04 | claim、pending、运行、通知 ACK 崩溃恢复同一 Turn；通知重试不重复执行 | Station 源测试，原生重开补充 |
| SSW-J5-05 | Provider / 模型失效明确失败，无“只准入即成功” | Station 实际执行测试 |
| SSW-J6-01 | 原会话忙碌时到点进入 FIFO，先前 Turn 结束前不启动；结束后原任务继续 | 原生 Journey |

准备和执行使用现有 owner：

```sh
.local/acceptance/python-venv/bin/python tooling/scripts/acceptance-run.py \
  --gate agent-scheduler-e2e --runtime-cell desktop-linux-native \
  --execution-policy development --work-item scheduled-session-wake --dry-run
```

检查通过后同一选择移除 dry-run 执行；development PASS 后移除 development
策略运行正式 acceptance。每次绑定实际 canonical worktree、commit、workspace
digest、Station build、客户端 binary 和细胞身份；源码改变后旧证据不能证明新源码。

结构门包括原工具决定复用、无第二 scheduler / 执行 worker / 通知连接、协议生成、
Desktop 类型与 Rust 编译、i18n、当前原型 surface admission。原生证据保留动作、
可见 DOM、窗口读数、任务与 Turn 原始身份、Provider 请求、截图和资源释放。

本次 Linux 证明不能推导 macOS / Windows 原生通过。Mobile 和 OS 冷启动不在范围。
源测试只证明其边界；当前正式结果与缺口由完成报告列明。
