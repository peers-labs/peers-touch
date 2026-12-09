# V11 原 Owner 接线决定

用户已授权实施 V11。检索范围与双分区交互沿原 Mobile Agent 合同，
不增加另一个配置服务、会话索引或客户端调度器。

置顶事实沿 Desktop 已使用的 `Conversation.meta.pinned`；
分区位置沿同一对象的 `meta.sort_order`。原 `ConversationService`
增加可靠 placement command，在一个事务内校验整个可访问分区的原 ID、
版本、置顶归属与完整成员，再保存位置和不可变回执。归档成员保留位置；
删除成员退出当前分区。跨端并发或筛选产生的残缺输入拒绝，不覆盖新顺序。
历史 Turn、模型、队列与后台回复不修改读者偏好。
未排序成员按创建时间和原 ID 保持稳定；Pin 移入新分区时保存
`append:<UTC 毫秒>`，排在已有明确位置和继承位置之后。
完整 reorder 把整个分区的位置正规化为 `0..n-1`；归档位置同样保留。
偏好保存增加对象版本，但不更新工作 `updated_at`。

现有通用 Actor preferences 是未实现的 stub，`config.preference` 是存储域，
不能把它们冒充已工作的远端偏好 Owner。继续复用 Conversation 原数据。

全局检索由原 Agent 会话查询 Owner 查询当前账号可访问的 Agent、会话标题和
原 user/assistant messages，包含归档，排除 deleted。查询不依赖已加载的
50 个话题；结果携带原 Conversation、message、Turn、seq 与版本。
分页、输入/输出 bounds、scope 与失效打开在服务合同中明确。
Mobile 沿 native 身份 transport 调用；打开先重新验证原对象和原 message，
再定位原历史窗口。相同读语义由 Desktop/通用搜索的原 contributor 消费，
不得复制一个扫描全部话题的 fallback。

原查询合同为 `model/domain/agent/agent_search.proto`，原
`ConversationService.SearchHistory/ResolveSearchHit` 暴露
`/agent/conversation/search` 与 `/agent/conversation/search/resolve`。
检索沿当前已选 display branch；未选 sibling、tombstone 和 tool/system 内容
不作为可打开的 user/assistant 命中。SQL 的 parent 递归与原
`projectMessageBranch` 同义；循环 parent 不导致无限递归。
输入按 literal substring 处理 `%/_/!`，上限 128 Unicode 字符；默认一页 50、
最多 100；cursor 按 kind/原 ID 前进，并绑定精确 query 和 JWT actor。
结果 snippet 最多 256 字符，消息 revision 绑定原 ID、Conversation、Turn、
seq、role、parent、content 与更新时间。Resolve 锁原 Agent/Conversation，
重新核对归属、访问、deleted、branch 及消息 revision，不能替换失效内容。

Mobile `agentSearch` 是原 session runtime 的查询子部件；250ms 输入收敛，
账号/意图/取消 fence 与原 native identity transport 共用。共享
`searchResults` 的存在禁止使用已读话题补命中；“下一页”替换一页有界结果，
返回保留查询。原 `AgentChatCache.locateMessageWindow` 按确切 seq 读一页，
先核对原 message ID 再写入同一加密 cache/cursor。失败不替换旧阅读页。
阅读锚仍存原 typed draft，不新建一个搜索历史存储。

原 `PersistTurnTextEvent` 在消息与文本事件的同一事务中写入 `messageId`；
调用者不能替代这个 ID。Live、持久化 replay 和 generated TextPayload
保留同一原身份。公共阅读 reducer 只合并同一消息的连续文本，不按内容
猜对应关系。Mobile 请求、最终回答和过程文本各自带原消息锚；过程命中
先展开同一 Turn disclosure，再按实际容器坐标定位。保存位置仍沿
`AgentDraftPayload.read_message_id`，旧无 Turn 消息按原 ID 展示且不开放
Turn 修改操作。历史窗口只有 assistant 时仍读取该原 Turn 的执行记录。
旧多消息事件没有 messageId 时不按相同正文或整轮定位冒充精确命中。

Desktop 原全局 Search composition 增加 `station.agent` /
`agent.station.read`，用同一 pinned Station transport 和原绝对 deadline
读取 `/agent/conversation/search/source/{query,hydrate,resolve}`。
它们仍由 `ConversationService` 持有：查询复用 `SearchHistory`，hydration
在一个 repeatable-read 事务中用原访问、branch、version 检查复核最多 100 个
原对象，打开复用 `ResolveSearchHit`。没有新增索引、权限库或客户端 transcript
扫描。定义/标题正文投影是当前原对象的有界预览；消息正文投影保持原消息字节。

原 ResourceRef 的 namespace 为 `agent:<原 Agent ID>`；Agent / Conversation
revision 是原对象版本，message revision 为 `<原内容 SHA-256>:<原 seq>`。
seq 仍被原 hash 和数据库复核绑定，不是客户端可替换的分页偏移。message
anchor 始终是原 message ID；`target_page` 不承载内容导航。`agent.station.open`
是宿主 allowlist，行本身不选择动作。所有此源读均 `no_store`、零 lease /
freshness、`owner_check_required`；当前账号 scope 与原 Station route 同时受 fence。
原 `SearchAgentHistoryRequest` 的 kind / Conversation 筛选属于检索语义，并绑定
cursor；变更任一筛选不能继续旧 cursor。
`source_revision` / `policy_revision` 是原已授权回复的确定性观察摘要，
不冒充单调数据库水位；一个 batch 的所有获准投影使用同一观察摘要。
当前四来源是两个原本机 snapshot 和两个原远端 whole-batch Owner；
原 320 在途读取、8 MiB 总内容和五秒预算不变。
