# type: applet —— Lynx 可视化界面

带 UI 的插件：Lynx bundle 运行在宿主受管 LynxView 中，只能经
`peers-touch.applet.bridge` + 能力网关访问宿主能力。真实最小样例：
`peers-plugins/applets/peers.hello`。平台构建细节用
[pt-official-applet-development](../../../modules/pt-official-applet-development/SKILL.md)。

## 何时选

需要自定义界面/交互（面板、卡片、编辑器、可视化）。纯指令用 skill，纯工具用 mcp。

## 包结构

```text
applets/peers.hello/
├── plugin.json
├── applet.manifest.json        # 类型专属清单
└── frontend/
    ├── package.json  rspeedy.config.ts  tsconfig.json  src/index.tsx
    └── dist-s0-src/main.lynx.bundle    # 构建产物（entry）
```

## plugin.json（摘自真实样例）

```json
{
  "schema": "peers.plugin/v1",
  "id": "peers.hello",
  "type": "applet",
  "name": "Hello",
  "description": "Minimal official applet used to validate the Peers plugin store pipeline.",
  "version": "0.1.0",
  "license": "MIT",
  "authors": [{ "name": "Peers Touch" }],
  "platforms": ["desktop", "web", "android", "ios"],
  "tags": ["example", "starter"],
  "runtime": { "kind": "lynx", "sourceDir": "frontend" },
  "release": { "manifest": "manifest.json", "compatManifest": "applet.json", "entry": "main.lynx.bundle" }
}
```

## applet.manifest.json（关键字段，摘自 hello）

```json
{
  "id": "peers.hello",
  "name": "Hello",
  "version": "0.1.0",
  "minPlatformVersion": "0.1.0",
  "targets": ["desktop", "web", "android", "ios"],
  "entries": { "lynx": "main.lynx.bundle" },
  "load": {
    "desktop": { "type": "lynx-web", "entry": "main.lynx.bundle" },
    "web": { "type": "lynx-web", "entry": "main.lynx.bundle" },
    "android": { "type": "lynx-native", "entry": "main.lynx.bundle" },
    "ios": { "type": "lynx-native", "entry": "main.lynx.bundle" }
  },
  "bridge": { "protocol": "peers-touch.applet.bridge", "version": "1.0.0" },
  "permissions": ["app.getContext", "lifecycle.reportReady", "storage.get", "storage.set", "ui.showToast"],
  "capabilities": [],
  "services": [],
  "skills": []
}
```

## 开发与验证

1. 在 `frontend/` 用 rspeedy 构建出 `main.lynx.bundle`（参考 hello 的
   `package.json`/`rspeedy.config.ts`）。
2. 界面不直接 import 宿主 API；需要能力时发 `RuntimeInvokeEnvelope`，经 Bridge
   校验 + 能力网关授权/配额/审计。
3. 用 Desktop `make desktop` 或插件商店/git 源加载，验证渲染、Bridge 调用、
   权限弹窗与生命周期（loading/active/paused/suspended/destroyed）。

## 注意

- 第三方 UI 一律 B1 沙箱，不得注入宿主组件树，不用 iframe/postMessage/直接 Tauri command。
- `permissions` 只声明用到的能力；高危能力走 consent。
