# Provider 插件管理原型

原型位于既有 Station Dashboard 入口，使用 `surface=provider-plugins`，
通过 `make -w run-prototype` 打开；不新增 Portal 卡片。它对应生命周期
设计 §5–§7 的列表、上传、进度、启停、卸载确认和类别错误。

完整呈现和公开类型位于 `packages/ui/composite/src/ai-provider-settings`，
原型提供样例状态与动作，生产宿主提供授权 API 与请求生命周期。
原型状态、反馈和准入记录以工程原型总账的 `dashboard-provider-plugins` 为准。

界面的主对象是已安装插件及其版本，上传是主动作，版本操作就近排列。
沿用共享 UI 的纸面、正文、状态、边界与间距角色；当前无 Dashboard
插件专属 UI Identity，复用 shared UI ID。固定反馈区与列表最小高度保持
空、加载、进度和失败之间的空间稳定；只在非终态呈现运行进度。
长身份可换行，窄宽度将版本动作排在其内容下方。

评审保留原有协议枚举、列表能力和卸载确认；拒绝宿主再写 DOM/CSS、
终态继续旋转及用原型成功推断真实安装成功。
实际浏览器的宽窄、深浅主题、失败恢复、键盘和卸载确认需单独记录。
Station 权限、上传持久化、换版和原生产品验收不由原型证明。
