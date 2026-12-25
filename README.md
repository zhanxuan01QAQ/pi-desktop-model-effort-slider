# 模型与推理强度滑块（PI-Desktop 插件）

这是一个真正的 PI-Desktop 插件（`io.github.zhanxuan01qaq.model-effort-slider`）：通过宿主提供的 `composerControl` 渲染插槽，把输入框里原本的「模型 + 思考等级」按钮替换为 Codex 风格的**分档推理强度滑块**，同时保留模型选择入口。模型列表、可用档位、真实默认档位全部来自 PI-Desktop 当前配置，不使用自造档位或 mock 模型。

![预览效果（独立预览页，与插件共用同一组件）](docs/screenshots/ultra.png)

## 功能

- **真实模型能力**：主进程调用 `pi.models.list()` 读取宿主当前就绪的模型与 `thinkingLevels`；可选调用宿主 `providers/list` 读取各模型真实 `defaultThinkingLevel`。不写死模型列表，也不把档位补齐成统一档数。
- **真实思考等级**：严格保留宿主返回的原文（`off / low / medium / high / xhigh / max` 等）；真实配置没有 `ultra` 档位，插件不会发明它。
- **接入真实会话**：读取当前活动会话（`.session-pane[data-visible="true"]` 的会话 id + 宿主 `sessionGet`）；提交时调用宿主自带本地桥接 `sessionConfigureModel`（`pi-desktop/session/configureModel`），与 PI-Desktop 输入框原生模型切换走同一通道。
- **不随便给默认档**：切换模型时，若当前档位新模型也支持则保留；若不支持则**不传 `thinkingLevel`**，由宿主解析并使用新模型真实配置的默认档位，插件随后以宿主返回结果为准。
- **分档交互**：Radix Slider 提供离散档位、拖动、点击轨道/刻度、键盘（←/→/↑/↓/Home/End 等）与 ARIA；拖动只本地预览，松手/点击/键盘确认时才提交；提交失败回滚并显示错误。
- **视觉**：蓝色胶囊轨道 `#008CFF`、圆形白色 thumb、离散刻度点；填充宽度与 thumb 位置由同一个归一化 Motion 值驱动；弹窗向上扩展，底部滑块位置保持稳定；跟随 PI 深/浅主题（`data-theme`）。
- **Ultra 仅视觉演示**：插件设置 `ultraDemo`（默认关闭）。开启后只把真实的 `max` 档呈现为紫色渐变、Canvas 星点与短促粒子效果，并显示「Ultra 视觉演示 · 非真实档位」；标签与档位值仍是 `max`，不新增/改名/替换任何等级。支持 `prefers-reduced-motion`，关闭弹窗/卸载时停止 Canvas 循环。
- **无闪电/极速模式图标**。
- **事件驱动外部同步**：通过宿主会话变更事件、原生模型 chip DOM 观察、活动面板属性变化以及窗口焦点/可见性同步；窗口隐藏时停止全部轮询定时器与 DOM 观察，空闲/弹窗收起时仅保留 15s/30s 低频兜底，不再每 0.9s / 1.4s / 3s 轮询。
- **不侵入宿主 React**：只注册自己的 `composerControl` 插槽、注入带 `data-pmes-style` 的样式；挂载期间用 CSS 隐藏宿主原 `.composer-model-thinking` 模型按钮（不会删除宿主节点，卸载即恢复）。

## 安装 / 开发加载

### 作为插件包安装

1. 在本目录构建插件渲染模块：`npm install && npm run build`（生成 `renderer/index.mjs`，同时在 `dist/` 生成预览站）。
2. 用 PI-Desktop 的插件工具打包：对目录 `model-effort-slider` 执行 **PluginCheck** → **PluginPack**，得到 `dist/io.github.zhanxuan01qaq.model-effort-slider-0.1.2.piplug`。
3. 在 PI-Desktop 插件页选择「安装插件包」安装 `.piplug`，按提示授权 `renderer.extension`（高风险，受信任代码在宿主窗口运行）与 `models.list`。

### 作为开发插件加载

- 已通过插件脚手架加载的开发插件在保存文件后自动热重载。
- **新增权限不会随热重载自动授权**：如果开发插件在已加载后新增了 `renderer.extension` / `models.list`，PI-Desktop 会停止自动重载并在插件行提示；请到插件页该行的 **More → Reload** 审核并重新加载（或重新加载该开发文件夹）。这与官方插件开发文档一致。
- 如打包时保留了 `node_modules`/`dist`，插件打包器会自动排除它们。

## 权限与数据边界

| 权限 | 用途 |
| --- | --- |
| `renderer.extension` | 在 PI 主窗口注册 `composerControl` 插槽、注入插件自己的样式；高风险权限，安装时由用户显式授权 |
| `models.list` | 主进程只读调用 `pi.models.list()` 获取真实模型与 `thinkingLevels` |

- 渲染模块声明 `rendererActions: ["plugin.call"]`、`rendererCallMethods: ["models.list", "preferences.get", "session.active"]`。
- 不申请网络权限（无 `net.*`），不申请文件读写权限（无 `fs.*`），不读取或记录供应商密钥。
- 会话读写通过 PI-Desktop 自带本地桥接完成：`sessionGet` 读当前会话、`sessionConfigureModel` 提交模型/等级、`providersList` 读取默认档位。插件主进程不直接调用危险桌控操作 `session/configure`（该操作每次需要原生确认弹窗，不适合日常切换）。
- 不联网、不发送模型请求、不修改工作区文件。

## 工程结构

```text
manifest.json                   PI-Desktop 插件清单（id: io.github.zhanxuan01qaq.model-effort-slider）
main.js                         插件主进程：models.list / preferences.get / session.active
renderer/index.mjs              构建产物：插件渲染入口（单文件 ESM，React/ReactDOM 走宿主 import map）
src/
  App.tsx / preview.css         独立预览页（开发/视觉调试用，不参与插件安装）
  plugin/
    renderer-entry.tsx          插件渲染入口：注册 composerControl 插槽、注入样式、主题/会话/设置钩子
    PiModelEffortAdapter.ts     真实宿主适配器：模型映射、会话读写、默认档处理、外部同步订阅
    bridge.ts                   plugin.call 与宿主本地桥接（含 envelope 解包）
  components/model-effort/      选择器 UI（Radix Slider + Motion + Canvas 粒子）
  mock/                         独立预览页使用的配置快照与 mock adapter
tests/
  model-effort.test.tsx         组件与真实配置预览测试（13）
  pi-adapter.test.ts            插件适配器与性能回归测试（14）
  plugin-renderer.test.tsx      插件插槽渲染/提交/卸载集成测试（2）
perf/
  harness.html / harness.ts     性能测试台（真实插件渲染入口 + 模拟 PI 宿主）
vite.config.mts                 独立预览构建（vite build → dist/）
vite.plugin.config.mts          插件渲染构建（vite build → renderer/index.mjs）
scripts/visual-check.mjs        独立预览页 Playwright 视觉验收脚本
scripts/perf-check.mjs          性能测试脚本（CDP CPU/内存/IPC/RAF/定时器/Observer）
docs/                           预览验收截图、报告与性能前后对比 JSON
```

## 构建与验证

```bash
npm install
npm test                 # Vitest：29 个测试
npm run build            # tsc --noEmit + 预览构建 + 插件 renderer/index.mjs 构建
npm run build:plugin     # 仅构建 renderer/index.mjs
npm run dev              # 独立预览页（5173），用于调试组件视觉
npm run verify:visual    # 独立预览页视觉验收（重建截图/录屏/报告）
npm run perf -- --out=docs/perf-after.json  # 性能测试台，输出 JSON 数据
```

插件校验/打包使用 PI-Desktop 插件工具（`PluginCheck` / `PluginPack`），不是普通 zip。当前检查结果：`PluginCheck` 通过，唯一警告为 `renderer.extension` 属高风险权限（需要用户授权，属预期）。

最新验证：

- `npm test`：**3 个测试文件、29 个测试全部通过**。覆盖真实配置预览组件（13）、插件适配器（14：模型映射、真实默认档、提交参数、不支持档位省略让宿主取默认、错误、外部变更快照、缓存提交不重复读会话、低频兜底与销毁清理、缺失会话/桥接）、插件渲染入口（2：`composerControl` 插槽注册、真实宿主读写、切模型省略不支持档位、`ultraDemo` 仅装饰真实 `max`、卸载清理）。
- `npm run build`：TypeScript 检查、预览构建、插件 `renderer/index.mjs`（约 369 KB，单文件 ESM）全部成功。
- 独立预览页视觉验收：`docs/visual-check-report.json`（`normal / max / ultra / model-picker` 截图与 `ultra-transition.mp4`）。
- 性能测试台：`docs/perf-before.json` / `docs/perf-after.json` / `docs/perf-report.json`，使用真实插件渲染入口 + 模拟 PI 宿主桥接，测量 CPU、堆内存、IPC/plugin.call、DOM 查询、定时器、监听器、Observer 与 Canvas FPS。

## 性能专项优化（0.1.2）

- **移除高频轮询**：适配器 900ms、活动会话 1400ms、偏好设置 3000ms 轮询全部移除；改为宿主会话事件 + 原生 chip/面板 DOM 观察 + 焦点/可见性驱动，仅页面可见时保留 15s/30s 低频兜底。
- **空闲 / 隐藏暂停**：页面隐藏时清理轮询定时器、断开 DOM Observer、停止 Canvas RAF；恢复可见时重新同步一次；弹窗关闭即卸载 Canvas 并停止 RAF。
- **减少冗余 IPC**：外部变更由适配器直接传递已读取快照，组件不再二次 `sessionGet`；提交复用缓存的会话 id/选择快照，提交前不再读一次 `sessionGet`；兜底 tick 先比较原生状态，未变化不调用 IPC。
- **有界缓存与释放**：供应商默认档缓存 60s / 512 条；主进程模型缓存 30s / 最多 500 条、设置缓存 5s；卸载 `destroy()` 清空缓存、定时器、监听器、Observer 与 RAF。
- **Canvas / 动画生命周期**：Ultra 星点与粒子只在弹窗打开且页面可见时运行；支持 `prefers-reduced-motion`；关闭弹窗后不残留 Canvas 或待执行 RAF。
- **实测结果**：闲置 30s IPC 34→0、plugin.call 10→1、DOM 查询 55→2；隐藏场景插件定时器 3→0、DOM 查询 3→0；Ultra 活跃 Canvas FPS 99→99（无下降），关闭 Ultra 弹窗后 IPC 2→0、待执行 RAF 0；提交延迟 7.1→7.1ms、IPC 3→1，会话切换延迟 1.1→1.1ms、IPC 2→1；30 次开关第二轮堆增量 0.21→0.21MB 且节点数稳定（收敛、无持续线性增长）。测试台含 1 个 Vite HMR 30s ping 环境定时器（前后均存在，不属于插件）。详细数据见 `docs/perf-report.json`。

## 与宿主版本的边界

- 以 PI-Desktop **0.25.1** 为对象实现并核对：`composerControl` 插槽、`.composer-right .composer-model-thinking`、`.session-pane[data-visible="true"]`、`pi.models.list()`、本地通道 `pi-desktop/session/get`、`pi-desktop/session/configureModel`、`pi-desktop/providers/list`。
- 宿主升级若改动这些 DOM 类名或本地通道名，需要同步更新 `src/plugin/bridge.ts`、`src/plugin/renderer-entry.tsx`。
- 模型名称显示优先使用用户别名或模型 id（`pi.models.list()` 不提供独立 displayName），供应商名称单独展示在模型列表里。
- 远程会话（`remote:`）沿用宿主限制，模型/等级由远端 Host 管理；本地会话的模型与思考强度切换走原生同一通道。
- 真实配置没有 `ultra` 档位；`ultraDemo` 只是视觉演示，不改变任何模型能力或会话等级值。

## 许可

[MIT](LICENSE)
