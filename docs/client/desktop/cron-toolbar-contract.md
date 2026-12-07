# Cron 工具栏

Cron 页的标题、任务数量与局部操作共用一行。共享呈现位于
`packages/ui/composite/src/cron-toolbar/`；原型和 Desktop 宿主接入同一组件，
各自提供任务投影、查询值和新增动作。

搜索默认只显示 quiet 搜索图标。激活后在原行展开公共搜索框并获取输入焦点，
按名称与描述即时过滤当前列表。关闭按钮或 Escape 清空查询、恢复完整列表、
收起输入框，并把焦点交还搜索图标。输入法组合期间的 Escape 不收起搜索。
展开与收起不增加工具栏高度，不跳转页面。

新增入口只显示 quiet「+」图标，保留可访问名称与提示。列表为空时不重复放置
新增按钮。工具尺寸和搜索焦点、显现动效由公共 IconButton 与 TextField 合同拥有，
宿主不重绘。选择依据见 [IconButton](../../architecture/platform/client/ui-system/specs/action.md#ui.spec.actionicon)。

不提供手动刷新入口。Desktop 继续由原有 15 秒轮询、保存和任务操作后的读取
更新列表。创建、编辑、执行、启停、删除与运行记录仍由原来的 Cron 业务 owner 执行；
本合同与工具栏原型不证明真实调度或运行结果。
