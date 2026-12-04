# 日志上报单体仓与管理台 Context Bundle

## Source Index

- 用户需求：在练刻 App 增加遥测、日志上报和“一键上报”按钮；使用方案一；指定日志 Supabase 项目 `gzeewrmhmpynzrqgrcgk`；改为 pnpm monorepo；管理侧独立 package。
- 代码事实：`package.json`、`pnpm-workspace.yaml`、`src/main.js`、`src/app-shell.svelte`、`src/pages/settings-page.svelte`、`src/lib/mobile-debug.js`、`src/lib/cloud-request.js`、`src/lib/cloud-config.js`、`src/lib/native-training.js`、`src/lib/init.sql`、`supabase/functions/supabase-oauth-token/index.ts`。
- 项目文档：`README.md`、既有 `docs/codemap/`、`docs/specs/`、`docs/micro_specs/`。
- 外部研究：Supabase Edge Functions、RLS、Sentry Capacitor、Firebase Crashlytics、PostHog Error Tracking/Session Replay 官方资料。

## Requirement Snapshot

- 建立客户端日志/遥测能力，便于排查 App 问题。
- 在设置侧提供用户可触发的“一键日志上报”。
- 日志报告统一写入用户指定的 Supabase 项目，而不是用户自选的数据同步项目。
- 代码仓库改成 pnpm monorepo。
- 日志管理侧单独作为一个 package。
- 主 App 采用 `apps/web`，Android Capacitor 壳采用 `apps/android`，管理台采用 `apps/log-management`；Android 通过 `apps/web/dist` 消费 Web 构建产物。

## Business Rules

1. 用户无需登录、无需连接个人数据空间即可提交问题报告。
2. 一键上报必须同时携带用户描述和有限的诊断上下文。
3. 诊断上下文只保留最近窗口，禁止默认上传完整训练数据、密码、token、请求 body 等敏感内容。
4. 上报失败不影响主应用使用；可以本地排队重试，但必须有上限。
5. 管理侧只能读取日志项目中的报告，不能将 service role 打包进前端。
6. 现有用户数据同步项目与固定日志项目必须隔离。
7. 现有 Android 原生工程和 GitHub Pages 主应用构建不能因新增 package 被破坏。

## Acceptance Criteria

- 根 workspace 能识别 `apps/web`、`apps/android` 和 `apps/log-management`。
- 主应用可初始化统一 logger，记录全局错误、未处理 Promise、关键业务/网络事件，并保留有限 ring buffer。
- 设置页可打开上报表单；提交后显示报告编号或可解释的失败状态。
- 上报接口只接收白名单字段，校验 payload 大小，并具备基本限流/幂等保护。
- 日志数据在指定项目 `gzeewrmhmpynzrqgrcgk` 的独立表中可被管理台查询。
- 管理台 package 可以登录、分页查看、筛选、查看详情，并显示日志内容和基础设备信息。
- 运行现有业务测试，并增加 logger/脱敏/序列化/上报接口相关测试。
- 不改变用户现有训练数据同步项目的行为。

## Constraints

- 必须使用现有 pnpm 体系；避免引入第二套包管理器。
- 先完成 Spec 和 Plan；未收到精确的 `Plan Approved` 不得实现。
- 不修改或删除现有用户数据表；日志表单独建表。
- 不将 `service_role`、OAuth client secret 或其他管理凭据放入 `VITE_*` 前端变量。
- 当前 `supabase/.temp` 链接的是其他项目，实施时需要显式指定目标项目，不能依赖隐式 link 状态。

## Confirmed Decisions

- 管理台首版需要独立构建/部署；不同 package 的改动触发不同构建部署流程，管理台变更不能触发主 App/Android 发布。
- 首版不做截图上传。
- 主 App 采用 `apps/web`，Android Capacitor 壳采用 `apps/android`，管理台采用 `apps/log-management`；不同应用目录独立构建部署。

## Open Questions

- 管理台独立部署的具体静态托管平台、域名和凭据名称仍待确定；通过 CI 环境变量注入，不写入源码。
- 管理员是否复用日志项目 Supabase Auth 邮箱登录？本计划默认复用，并用管理员 allowlist/role 保护查询。
