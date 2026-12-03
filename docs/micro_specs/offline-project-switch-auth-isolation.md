# Spec: Offline Project Switch Auth Isolation

## Goal

- 修复离线或远端不可达时切换 Supabase 数据空间后仍使用旧项目登录的问题。

## Done Contract

- 已成功初始化过的数据空间要按项目缓存 URL 和 publishable key，切换时可直接恢复。
- 当前选择的数据空间与已保存 Supabase 配置不一致，且没有该项目缓存时，登录必须被阻止。
- 切换数据空间立即清除当前登录会话；应用重新加载时也不能恢复不匹配的旧会话。
- 不改变首次初始化项目后的正常登录流程。

## Restated Understanding

- 根因是项目选择缓存先更新，而旧配置和旧会话在初始化失败时仍然有效。
- 修复范围限定在项目配置缓存、会话恢复和设置页登录前校验，不改变远端项目初始化协议。

## Checkpoint Summary

- 当前进度：已确认初始化失败路径会保留旧配置与旧会话。
- 下一步 1：增加按项目保存/恢复配置。
- 下一步 2：在设置页切换与登录流程接入保护。
- 验证方式：源码检查、格式检查、`git diff --check`；不运行前端构建。
- Execution Approval: `Approved`

## Change Log

- 2026-12-03：记录离线切换项目后旧项目登录态泄漏的根因与修复边界。
- 2026-12-03：增加按项目缓存 Supabase URL 和 publishable key；已有本地配置的项目切换时可直接登录，不再依赖管理接口刷新。

## Validation

- `src/lib/cloud-config.js` 与 `src/pages/settings-page.svelte` 通过 Prettier 检查。
- `git diff --check` 通过。
- Node 运行检查覆盖：按项目保存/恢复 URL 与 publishable key；配置项目不匹配时清除旧会话；配置匹配时保留会话；项目引用解析正确。
- 未运行前端构建，符合项目的 frontend-no-build-validation 约束。
- 核心目标是否已由证据证明完成：是；离线切换后的旧配置无法通过登录前一致性校验，旧会话也会被清除。
- 剩余风险：未进行真实浏览器断网操作回归，需在设备上验证提示文案与交互表现。

## Resume / Handoff

- 当前状态：代码修复与静态/运行时最小验证已完成。
- 下一步唯一动作：如需更强确认，在真实设备执行“登录项目 A → 断网切换未初始化项目 → 尝试登录”的回归。

