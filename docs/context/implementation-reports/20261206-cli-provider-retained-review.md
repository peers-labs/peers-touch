# Provider 设置产品合同摘要续审

仅在 peers-lark，沿用 `feedback-e0ad921af9dc197a1b778dc0`。
本轮设计合同从接入目标更新为本分支实际实现及未完整通过的证明，
使同一 Dashboard 设置界面的合同依赖摘要过期。没有新增界面或动作。

重新读取原型与生产适配器：两者继续使用同一 `AIProviderSettingsSurface`。
管理员保存账号文件与 API 密钥仍进入同一凭据 Owner；界面不回读秘密，
保存不代表厂商登录完成，可选原生模型仍由 CLI 提供方管理。
运行期账号更新继续核对原资源和封套，不替代管理员配置或放宽界面权限。

已重新查看
[原账号模式截图](./native-artifact-current-provider-account.png)和
[原密钥模式截图](./native-artifact-current-provider-key.png)。
560×900 窗口中表单、等宽凭据选项及保存动作可读。复用
[此前实际界面评审](./native-artifact-provider-surface-review.md)的切换记录，
不将旧截图写成本轮新渲染，不重新执行未变的保存和移除操作。

按现行自训练宪章 §2 的单一共享呈现及事实职责、Provider 产品合同续记
Agent 准入。这只恢复原 Native 验收的当前源码准入，不是用户确认、
凭据托管证明、厂商登录或整项 CLI 功能通过。
