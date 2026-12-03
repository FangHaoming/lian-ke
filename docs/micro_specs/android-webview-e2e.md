# Android WebView 资源更新端到端测试

## 硬约束

- Android E2E 禁止使用 Live Reload、Vite dev server 或 `cap run --live-reload`。
- E2E 必须使用生产构建产物：`vite build` → `cap sync android` → Gradle APK → ADB 安装 → 真实 Android WebView 验证。
- `scripts/android-dev.mjs` 仅用于本地开发调试，不得作为 E2E 验证入口。

## 环境与运行

需要 Node.js 22（与项目 engines 一致）、JDK 21，以及 Android SDK。若默认 Node 较旧，运行脚本会自动查找 nvm/fnm 已安装的 Node 22。Apple Silicon macOS 提供自动安装脚本：

```bash
# 首次安装；下载数 GB 的官方 SDK/镜像，并接受 Android SDK 许可。
node scripts/android-e2e/setup.mjs --accept-sdk-licenses
# 后续一键运行，无需 Android Studio，也无需手动打开模拟器。
node scripts/android-e2e/run.mjs
# 快速模式：优先复用专用模拟器；没有运行时自动启动，但每次仍重新构建并安装 APK。
node scripts/android-e2e/run.mjs --reuse-device
# 非 headless：新启动的模拟器显示 Android 窗口，便于观察真实 UI。
node scripts/android-e2e/run.mjs --headed
# 失败时保留脚本启动的模拟器和窗口，便于检查现场。
node scripts/android-e2e/run.mjs --headed --keep-device-on-failure
# 关闭项目专用模拟器，不影响其他模拟器。
node scripts/android-e2e/run.mjs --stop-device
# 本地 Android 开发：可见模拟器 + Capacitor Live Reload。
node scripts/android-dev.mjs
```

也可通过 `pnpm test:android-setup -- --accept-sdk-licenses`、`pnpm test:android-webview` 调用。若 Codex 的 pnpm 包装器尝试自动重装依赖，使用上述 Node 入口。运行前需要已有项目 node_modules。

默认 JDK 为 `.local/jdk21/Contents/Home`，SDK 为 `.local/android-sdk`，AVD 为 `.local/android-avd`，Gradle 缓存为 `.local/gradle`。它们不进入 Git。可通过 `LIANKE_JAVA_HOME` / `JAVA_HOME`、`ANDROID_HOME` / `ANDROID_SDK_ROOT` 指定现有环境；模拟器名称用 `LIANKE_AVD`（默认 `lianke-e2e`），设备用 `ANDROID_SERIAL`（仅允许 emulator）。多台模拟器在线时建议显式指定设备。

`node scripts/android-dev.mjs` 会自动启动可见专用模拟器，并执行 Capacitor Live Reload。修改 `src/` 后 Vite 会自动刷新 Android WebView；按 `Ctrl-C` 会停止开发进程，并关闭本次自动启动的模拟器。需要无窗口开发时可加 `--headless`。

`--reuse-device` 优先复用正在运行的同名专用 AVD；如果设备不存在，脚本会自动启动它。两种情况下都执行 Web 构建、Capacitor 同步、Gradle APK 构建、APK 安装和全部 WebView 断言。

默认模式使用 `-no-window` 的 headless 模拟器。`--headed` 或 `--non-headless` 会在自动启动模拟器时显示窗口；如果同时使用 `--reuse-device`，已有模拟器不会改变显示模式，需要先关闭后再用 `--headed` 启动。

`--stop-device` 只查找并关闭 `lianke-e2e` 专用 AVD；设备不存在时安全退出，不会构建 APK，也不会终止其他模拟器。

## 实际执行流程

脚本复制当前工作区源码到 `.local/android-e2e/source`（包含未提交改动），复用 node_modules，在副本中构建。不会在原项目执行 Capacitor sync，也不会覆盖原项目的打包资源。

E2E APK 使用 `com.fanghaoming.lianke.e2e` 独立包名。每次运行只清除此包的数据；不修改正式 App 数据。未发现运行中的模拟器时会启动专用 AVD，并在结束后关闭自己启动的模拟器。仅自动复用同名专用 AVD；其他正在运行的模拟器不会被自动选用。显式设置 ANDROID_SERIAL 时可指定其他模拟器。已有模拟器会保留。断网用例会临时关闭模拟器 Wi-Fi / 移动数据，并在 finally 恢复。

默认成功或失败都会关闭脚本启动的模拟器；传入 `--keep-device-on-failure` 后，失败时会保留该模拟器和可见窗口。可用 `--stop-device` 手动关闭。

本机固定端口 18765 提供受控资源，经 adb reverse 映射到设备。只有 E2E Gradle 构建允许该 loopback HTTP 地址；Vite 仅在 `LIANKE_E2E=1` 时编译测试地址。正式构建保留 GitHub Pages 地址及 HTTPS 下载规则。测试副本的 Capacitor 配置允许 mixed content / WebView 调试，正式配置不变。

通过 ADB 安装、启动、force-stop，使用真实 WebView 的 Chrome DevTools Protocol 选择按钮、点击和检查 DOM。页面中测试专用 A/B/C 标记及截图用于确认实际资源内容，而非只检查磁盘标记或返回值。

覆盖：

1. 首次安装显示 APK 内置 A。
2. 点击真实“更新界面内容”按钮，下载并渲染 B。
3. 强行停止后冷启动仍显示 B；自动检查同版本不下载资源。
4. 再次点击更新提示已是最新，无同版本箭头提示及资源下载。
5. 关闭模拟器网络后冷启动仍能渲染 B。
6. 恢复网络，提供 C；重启后自动检查应用 C，无手动点击。
7. 更新服务器不可用时，再次冷启动仍使用 C。

## 结果与排障

## 模拟器性能优化

这个项目的 E2E 页面包含较大的图表和 WebView 资源，默认 2 GB 内存、关闭 GPU 的 AVD 容易让 Android System UI 出现 ANR。专用 AVD 已调整为 4 GB RAM、SwiftShader GPU、4 个 CPU 核，并关闭摄像头和音频；脚本启动时也显式传入同样的内存、核心数和 GPU 参数。重新创建或修复 AVD 时运行 setup 脚本即可写回这些配置。

保留 `-no-snapshot` 可以验证真正的冷启动，但会变慢。日常只验证页面交互时可在本地把它改为 `-no-snapshot-load`，保留一次干净快照后启动会快很多；发布前的冷启动回归仍应使用默认配置。模拟器运行期间关闭 Android Studio、浏览器大标签页和其他高内存进程，减少 System UI 抢不到内存的机会。

如果仍看到 System UI ANR，先确认宿主机剩余内存至少 8 GB，再删除并重建专用 AVD；不要在同一台机器上并行启动多个 4 GB 模拟器。测试断言通过 CDP 读取 WebView DOM 和资源标记，截图只用于视觉留档，因此单次截图出现系统弹窗时应先看 `report.json` 和 DOM 断言结果。

每次结果保存在 `.local/android-e2e/reports/<时间>/`：`report.json`、步骤截图；失败时额外保存 `failure.png`、`logcat.txt`。自行启动模拟器时有 `emulator.log`。

出现构建失败时先检查 SDK 下载、Gradle / Maven 网络连接、Node 版本；模拟器启动失败时查看 emulator.log。首次运行可能需要 macOS 允许模拟器访问虚拟化或本地网络。浏览器 DOM 测试是在 Android WebView 内执行，但不代替不同厂商真机兼容性验证。

APK 安装阶段由脚本等待 Package Manager 就绪，并在 30 秒超时后最多重试 3 次；报告会记录 `phase: installing-e2e-apk`。如果仍失败，先关闭其他模拟器和 Android Studio，再复跑；不要手动清除正式 App 数据。ADB、安装、重启和 WebView 连接均有超时，脚本不会无限等待。

每次运行开始会先重置专用 ADB server，避免上一次模拟器退出后遗留的失效 server 被复用；Package Manager 健康检查使用 `pm path android`，比完整包列表更快、更稳定。
