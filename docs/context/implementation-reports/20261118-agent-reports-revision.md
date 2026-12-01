# Agent 两份报告的交叉审查修订记录

修订日期：2026-11-23；研究源码快照仍为 2026-11-18 的固定 HEAD 与当前归档字节。范围仅报告、设计候选和可视阅读；没有按候选实施生产内核。

原交叉审查 [cross-review.md](file:///home/shuxian/peers-some/peers-touch/agent-lifecycle-review/cross-review.md) 保留为发现时的历史记录。其“尚未修订”描述属于前一轮，下列为后继处理，不改写审阅历史。

本次另外补齐 A–M 的85节点取舍账本，独立标示现有事实、比较判断、采用方式、变更影响。内部替换、协议扩展、行为变化、持久迁移与不可逆销毁分别列出；每个节点有继承／新增／对齐／结合验收和 R/J 映射。结构优势不作为运行效果优势。

| 发现 | 等级 | 文档修订 | 核对位置 |
| --- | --- | --- | --- |
| CR-01 | P1 | R4 拆 R4a/R4b；R4a 资源身份、授权字节及模型编码先于 R3 视觉闭环；Turn S3 对应 R4a，完整 S4/S5 UI 后置。 | 整体第7节、G05/I03 账本；Turn 1.1/S3/依赖图 |
| CR-02 | P1 | 已 dispatch 调用按原快照和真实回执结算；当前轮后续 dispatch 与新轮均重核当前授权，撤权拒绝。加入运行中停用 binding 后下一调用拒绝场景。 | 整体 R7、B02/D02/L03/L04；Turn S6 |
| CR-03 | P2 | 消费者目录、账户默认 CAS、运行准入/readiness 分列；authority 失败清受影响投影，草稿可保选择意图但不是有效授权。 | 整体4.2、A02/B04/L01 账本 |
| CR-04 | P2 | 截断器尝试保存全文，新增路径 text 提示和成功时 outputPath；保留原 file，不自动新增全文 file；7天是保留配置，不承诺永久。O18/T-O18 来源标题与正文同步。 | Turn3.1/3.4、两份来源索引/evidence |
| CR-05 | P2 | TimelineRow 是13种；另一个专用工具 renderer 计数仍14。 | Turn2/3.3、可视附录 |

报告引用、源码身份、节点覆盖、两份设计一致性及网页交互将记录在 revision-checks.json 和 report-browser-validation.json。以上修订没有替代产品真实 Journey；J01–J15 均 UNPROVEN。不可逆 purge/wipe 只是待评审候选，本次未执行。
