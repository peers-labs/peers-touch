# 文件树逐元素复审（2026-11-16）

> 范围：Agent 工作台「文件」标签的文件树与变更列表。仅原型表达，不接通真实 FS / git。

## 1. 复审结论

上一版反人类的根因不是数据，而是渲染层：

- 树行用了 `fullWidth` 的公共 `Button`，但没有声明 `contentAlign="start"`，
  公共按钮默认内容居中。每行名称长度和徽章不同，居中后的左边缘随机漂移，
  视觉上伪造出错误缩进（根文件反而比目录更靠右）。
- 页面手写递归 `TreeRow`，没有 `role=tree/treeitem`、`aria-level` 和方向键
  导航，也没有层级连接线。
- 「变更」列表的全宽按钮存在同类居中问题。

## 2. 修正方式（正确层，不打补丁）

1. 增强公共 `packages/ui` 的 `Tree` 原语，而不是在页面继续手写：
   - `TreeNode` 增加可选 `icon`、`trailing` 槽；
   - `Tree` 支持受控 `expanded` / `defaultExpanded` / `onExpandedChange`；
   - 行内固定 chevron / icon / label / trailing 轨道，标签始终左对齐并省略；
   - 嵌套 `role=group` 统一拥有缩进与左侧连接线；
   - 保留既有 ARIA 与方向键语义，旧调用方属性全部向后兼容。
2. `FileDock` 只负责把确定性 FS 种子映射成 `TreeNode`，拥有展开/选择：
   - 点目录切换展开，点文件进入详情；
   - 目录变更计数、文件 git 短状态作为尾部徽章；
   - 删除手写 `TreeRow` 及其页面 CSS。
3. 「变更」行改用 `contentAlign="start"`，与文件树共享同一条左对齐轨道。
4. 工作区根名称保留省略号，同时 `title` 提供完整路径。

## 3. 逐元素核对

| 元素 | 结论 |
| --- | --- |
| 根级目录/文件 | 统一左缘，不随名称或徽章宽度漂移 |
| 同级目录（desktop / station） | 同一缩进轨道，不再逐级假嵌套 |
| 深层目录（src 等） | 每层固定缩进，连接线表达父子关系 |
| 叶子行与目录行 | chevron 槽等宽，文件图标与文件夹图标对齐 |
| 展开/折叠 | 受控状态，点击目录或左右方向键均可切换 |
| 计数 / git 徽章 | 尾部固定轨道，语义色区分 M/D/A/R/?? |
| 文件详情 | 点击文件进入，返回后保持原展开状态 |
| 变更标签 | 7 条变更同一左缘，不溢出面板 |
| 窄屏 | 容器低于断点时工作台整体隐藏，不压缩树 |
| 可访问性 | `role=tree/treeitem`、`aria-level`、`aria-expanded`、方向键 |

## 4. 验证

- 18 条浏览器断言通过：层级几何、ARIA、连接线描边、展开折叠、详情打开、
  变更行对齐、窄屏断点与运行时错误。
- `tsc --noEmit`、peer-only-gate、primitive-layer-guard 与 portal build 通过。
- 真实文件系统、git 状态和持久化仍为 UNPROVEN，本页只表达终态交互。
