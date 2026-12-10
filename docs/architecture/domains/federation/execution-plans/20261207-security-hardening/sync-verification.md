# 联邦同步验证

FH-07 以已提交账本为进度真源。每轮先读取当前 Sequencer，拉取最多 100 个事件；
事务成功后才投影 cursor。短页保持 lagging，只有观察到的远端 head hash 与已提交
前缀一致才报告 healthy。cursor 写入失败返回错误，下轮仍从账本恢复。

事务返回是否首次插入，精确重复不会再次发布本机提醒。提醒发布失败与账本提交
分别处理：错误返回，账本保留，后续 poll 和客户端 ledger fetch 可恢复数据；
这里不承诺一次失败的 SSE 提醒自动补发。

九个 `TestSync` 顶层检查使用真实签名事件和临时 SQLite。传输端口只注入分页
与中断，提醒端口只记录副作用或注入失败，没有模拟账本算法或数据库：

- 部分页、中断和重叠页恢复，不跳过事件，也不重复发布；
- nil、错误 Federation、缺口、坏签名、空页和超限页拒绝，随后有效重试通过；
- 任意放大的 cursor 和 cursor 写入失败不影响账本起点；
- membership 事务失败回滚 event/head/projection，cursor 不前进，修复故障后续跑；
- 提醒失败保留已提交进度，并向调用方返回；
- 并发同一事件只首次插入的一方发布；
- 错误远端 head 长度拒绝，head hash 与前缀不一致标记 fork；
- stale tick 中的旧 Sequencer 不控制下一轮路由，后继独立密钥事件继续同步。

```sh
go -C apps/station/app test ./subserver/federation/... ./internal/identity -count=1 -timeout=180s
go -C apps/station/app test -race ./subserver/federation/... \
  -run 'TestSync|TestSequencerHandover' -count=1 -timeout=180s
```

两条检查通过。完整日志在机器证据根 `fh-20261207/federation/sync-source.log`
和 `sync-race.log`。初次新增 trigger 使用了错误表名，按实际
`federation_station_membership` 修正后重新通过；没有为测试改动产品规则。
本次属于源码与临时数据库 FUNCTIONAL_CHECK；未选择 Profile、启动 Station，
跨 Station 真实网络中断与原生客户端表现仍为 UNPROVEN。
