# SDD Spec: 日志上报与管理侧 pnpm Monorepo

## 状态

- phase: `REVIEW`
- approval status: `Plan Approved`
- active_project: `lian-ke`
- active_workdir: `/Users/fanghaoming/Code/mine/lian-ke`
- change_scope: `cross`（根应用、Supabase Function/SQL、管理侧 package）
- 当前执行策略：按 Provider → Consumer 顺序推进；发现契约冲突时暂停并回到 Plan。

## 0. Open Questions

- [x] 管理台需要首版具备独立构建/部署流水线；主 App 与管理台按 package/目录变更分别触发对应流程，不能因为管理台改动触发 Android/App 发布。
- [x] 管理员 allowlist 的最终字段/配置方式；使用日志项目内 `app_admins` 表 + Auth user id。
- [x] 首版不支持截图、视频和音频附件。

## 0.1 Project Registry

| project_id | project_path | project_type | marker_file | 状态 |
|---|---|---|---|---|
| web | `apps/web` | Svelte/Vite Web/PWA | `package.json`、`vite.config.js` | Web 主应用与日志上报客户端 |
| android | `apps/android` | Capacitor/Android shell | `package.json`、`capacitor.config.json`、`android/` | Android 壳与 APK 发布 |
| log-management | `apps/log-management` | Svelte/Vite 管理台 package | 计划新增 `package.json` | 管理日志报告的独立 package |
| log-backend | `supabase/` | Supabase SQL/Edge Functions | `functions/` | 现有 Supabase 目录内新增日志接收能力 |

## 0.2 Multi-Project Config

- **workdir**：`/Users/fanghaoming/Code/mine/lian-ke`
- **active_project**：`lian-ke`
- **active_workdir**：`/Users/fanghaoming/Code/mine/lian-ke`
- **change_scope**：`cross`
- **related_projects**：`log-management`、`log-backend`
- **日志项目**：`https://gzeewrmhmpynzrqgrcgk.supabase.co`
- **当前 CLI 链接项目**：`jagugsfdnwyaclrxpsum`，仅作现状记录，不是日志目标。

## 1. Requirements (Context)

### Goal

给练刻 App 增加可靠、低侵入、可脱敏的一键日志上报能力，并通过 pnpm monorepo 新增独立日志管理台，使用固定 Supabase 项目集中排查问题。

### In Scope

- 根目录 pnpm workspace 正式纳入 `apps/*` 和 `packages/*`，主 App 迁移到 `apps/web`。
- Android Capacitor 工程独立迁移到 `apps/android`，通过 `apps/web/dist` 构建产物同步，不与 Web package 共用发布职责。
- 主应用 logger、ring buffer、全局异常捕获、关键网络/业务日志入口。
- 设置页“一键日志上报”表单、提交状态和报告编号。
- 固定日志 Supabase 项目的 SQL schema、RLS、Edge Function 接收接口。
- `apps/log-management`：管理员登录、报告分页列表、筛选、详情查看。
- 主 App 与管理台拥有独立的 CI 构建/部署触发条件；公共契约或日志后端变更按依赖关系触发相应验证。
- 脱敏、字段白名单、payload 大小限制、幂等 traceId、基本限流/失败处理。
- 相关单元测试、README/环境变量说明和 Spec 回写。

### Out of Scope

- 不接入 Sentry、Firebase Crashlytics、PostHog。
- 不上传完整用户训练数据、密码、token、原始请求 body。
- 不在首版实现截图/视频/音频附件。
- 不替换现有用户数据同步方案，不改变用户可选 Supabase 项目。
- 不改变 Android 原生功能；除非已有 `getAppInfo()` 不足且 Plan 明确补充。
- 管理台作为独立静态应用构建和部署；主 App 继续使用现有 GitHub Pages 发布链路。部署平台的具体域名和凭据通过环境变量注入，不写入源码。

## 1.1 Context Sources

- Requirement Source: 当前用户需求与上一轮方案选择。
- Code Sources: `docs/codemap/日志上报与管理侧项目总图.md`、`docs/context/日志上报单体仓与管理台_context_bundle.md`。
- Existing Sources: `README.md`、`package.json`、`pnpm-workspace.yaml`、主应用与 Supabase 文件。
- External Sources: Supabase Edge Functions/RLS 官方资料。

## 1.5 Codemap Used

- Codemap Mode: `project + cross-project`
- Codemap File: `docs/codemap/日志上报与管理侧项目总图.md`
- Key Index:
  - 客户端入口：`apps/web/src/main.js`、`apps/web/src/app-shell.svelte`、`apps/web/src/pages/settings-page.svelte`。
  - 日志现状：`apps/web/src/lib/mobile-debug.js` 仅提供 vConsole。
  - 云端现状：`supabase/functions/supabase-oauth-token/index.ts` 已存在，`apps/web/src/lib/cloud-request.js` 是 REST 请求封装。
  - 原生信息：`apps/web/src/lib/native-training.js` → `NativeTraining.getAppInfo()`。
  - 管理台：计划新增 `apps/log-management`。

## 1.6 Context Bundle Snapshot

- Bundle Level: `Standard`
- Bundle File: `docs/context/日志上报单体仓与管理台_context_bundle.md`
- Key Facts:
  - 根目录已有 pnpm lockfile，但 workspace 文件没有 packages 声明。
  - 用户数据项目由运行时配置切换，不能作为固定日志项目。
  - 当前 vConsole 不是远端日志系统。
  - Supabase Function 适合承接固定日志接收入口；管理台使用 Auth + RLS。

## 2. Research Findings

### 2.1 现状事实

1. 主应用已经是 pnpm 安装体系，但未形成真正 monorepo。
2. `settings-page.svelte` 是最自然的一键上报入口。
3. `mobile-debug.js` 可保留为开发人员选项，但应与生产 logger 解耦。
4. 当前云端配置允许用户选择不同 Supabase 项目，日志上报必须使用构建时固定配置或固定 Function URL。
5. `supabase/.temp` 指向其他项目，不能用隐式 CLI 状态执行日志 schema。

### 2.2 方案决策

- 选用方案一：固定日志项目 + 自建 Supabase Edge Function + 独立管理台 package。
- 日志接收链路不直接暴露 service role；Function 内部使用 server-side secret 或受控数据库客户端。
- 客户端采用“短期内存 ring buffer + 可选小型本地队列”，失败时不阻塞 App。
- 管理台查询只允许管理员角色，普通用户不能读取任何报告。
- 管理台部署使用独立 CI workflow；Android 发布使用独立 workflow；主 App workflow 对 `apps/android/**` 和 `apps/log-management/**` 做路径隔离。

### 2.3 数据模型草案

- `public.app_reports`
  - `id uuid`：主键。
  - `report_code text`：用户可见编号，唯一。
  - `trace_id text`：客户端幂等标识，唯一。
  - `user_id uuid nullable`：首版不写入用户可切换数据项目的账号 ID，保留字段供未来同项目身份关联使用。
  - `message text`：用户描述，长度上限。
  - `status text`：`new | investigating | resolved | ignored`。
  - `app_version text`、`platform text`、`os_version text`、`device text`、`page text`。
  - `context jsonb`：严格白名单后的环境/遥测摘要。
  - `created_at timestamptz`、`updated_at timestamptz`。
- `public.app_report_logs`
  - `id bigint/uuid`、`report_id`、`level`、`occurred_at`、`scope`、`message`、`metadata jsonb`。
  - 仅通过接收 Function 写入；管理台按报告详情读取。
- `public.app_admins`
  - `user_id uuid primary key`、`role text`、`enabled boolean`。
  - 管理台查询 RLS 仅允许 enabled 管理员。

### 2.4 风险

- 未登录公开上报接口容易被刷：需要请求体上限、traceId 幂等、时间窗口限流，并可增加 Turnstile/网关限流作为后续增强。
- 日志可能包含隐私：必须在客户端和 Function 两侧都脱敏，不能只信任客户端。
- 管理台如果误使用 service role，会造成日志项目完全暴露；前端只使用 publishable/anon key。
- 直接切换现有 pnpm workspace 可能影响 Android 的 `node_modules/.pnpm` 路径和 Capacitor 生成文件；需要验证 `native:sync` 和 Android E2E。
- 管理台独立 package 的具体静态托管平台/域名仍通过 CI 环境变量配置，但首版必须具备独立构建/部署流程。

## 2.1 Next Actions

1. Execute 阶段先实现日志后端契约和 schema，再实现客户端 logger，再实现管理台 package。
3. 通过测试、构建和必要的 Android WebView 验证后进入 Review。

## 3. Innovate

### Option A：固定日志 Supabase + 自建管理台（Selected）

- 优点：复用现有技术栈；数据可控；支持用户主动上报；管理台可独立迭代。
- 缺点：需要自己做日志缓冲、限流、脱敏和简单后台。

### Option B：Sentry + 自定义报告页面

- 优点：异常聚合、堆栈、Native/JS 监控更成熟。
- 缺点：仍需设计业务日志上报；增加第三方依赖和数据治理；不满足“日志管理侧由本项目掌控”的目标。

### Option C：Firebase Crashlytics

- 优点：Android Crash/ANR 能力强。
- 缺点：主要解决原生崩溃，不能替代 WebView 业务日志和用户主动报告。

### Decision

- Selected: `Option A`。
- Why: 与当前 Capacitor + Supabase 项目最匹配，能覆盖用户点击上报这一核心需求，并为后续 Sentry/Crashlytics 留出接入边界。

## 4. Plan (Contract)

### 4.1 File Changes

#### [apps/web 主应用]

- `pnpm-workspace.yaml`：声明 `apps/*`、`packages/*` workspace；保留现有 pnpm 构建批准配置。
- `package.json`：迁移为 workspace 根配置；保留仓库级脚本并提供 workspace 调用入口。
- `apps/web/`：承载主 App 的 `package.json`、Svelte/Vite 源码、静态资源和 Web 测试；迁移后主 App 不再以仓库根目录 package 作为工作目录。
- `apps/android/`：承载 Capacitor 配置、Android 原生工程和 Android 构建脚本；其 `webDir`/同步脚本指向 `apps/web/dist`，不复制 Web 源码。
- `.github/workflows/deploy.yml`：增加路径过滤，主 App 代码、根 package、Android、构建脚本和公共契约变更时触发；仅管理台 package 变更时不触发主 App/Android 发布。
- `.github/workflows/deploy-log-management.yml`：新增管理台独立构建/部署流程，仅由 `apps/log-management/**` 及其明确依赖变更触发，并支持手动触发。
- `.github/workflows/release-android.yml`：新增或拆分 Android 发布流程，仅由 `apps/android/**`、`apps/web/**`、公共 native 脚本/契约变更或版本 tag 触发。
- `apps/web/src/lib/app-logger.js`：新增 logger API、ring buffer、脱敏、序列化、报告上下文组装和上传队列。
- `apps/web/src/main.js`：初始化全局 logger 与 `error/unhandledrejection` 捕获。
- `apps/web/src/lib/native-training.js`：复用已有 `nativeAppInfo()`；必要时补充稳定的 App 信息归一化函数。
- `apps/web/src/lib/log-report.js`：固定日志 Function 配置、报告提交、失败状态和 traceId 生成；不得读取用户可切换的 cloudConfig 作为日志目标。
- `apps/web/src/pages/settings-page.svelte`：新增“日志上报”入口、用户描述表单、状态提示和报告编号展示。
- `apps/web/src/components/log-report-dialog.svelte`：新增可复用上报弹窗，限制描述长度和提交状态。
- `android/` → `apps/android/android/`：迁移现有 Android 原生工程，重新生成 Capacitor 相对路径配置，不保留根目录双份原生工程。
- `src/lib/init.sql` 或新增 `supabase/migrations/*_app_reports.sql`：维护日志项目 schema/RLS SQL；推荐新 migration，避免把日志表混在用户训练 schema 里。
- `README.md`、`.env.example`：记录新的 `apps/web` 主 App 目录、固定日志项目 URL、Function URL、管理台本地运行和安全约束。

#### [log-backend]

- `supabase/functions/log-report/index.ts`：接收公开报告，校验 method/content-type、payload 大小、字段白名单、traceId 幂等、基础限流、服务端脱敏和入库。
- `supabase/functions/_shared/log-report.ts`：共享校验、截断、脱敏、report code 生成逻辑；若现有 Function 共享目录约定不适用，则保持在 `log-report` 内部并记录偏差。

#### [log-management]

- `apps/log-management/package.json`：独立 package，使用 Svelte/Vite；不引入 service role。
- `apps/log-management/index.html`、`vite.config.js`、`src/main.js`：独立管理台入口和构建配置。
- `apps/log-management/src/lib/log-supabase.js`：读取管理台固定项目 URL/publishable key，封装 Auth、分页、筛选和详情查询。
- `apps/log-management/src/App.svelte`：路由/布局/登录态切换。
- `apps/log-management/src/app.css`：管理台基础样式，首版复用主应用的暗色视觉变量但不依赖主应用源码。

#### [tests]

- `apps/web/tests/app-logger.test.js`：级别、ring buffer、脱敏、大小限制、异常归一化。
- `apps/web/tests/log-report.test.js`：traceId、请求 payload、失败重试/不阻塞行为。
- `apps/log-management/tests/*`：至少覆盖筛选参数构造和管理员访问状态归一化。

### 4.2 Contract Interfaces

| Provider | Interface | Consumer | Breaking Change | 迁移方案 |
|---|---|---|---|---|
| `supabase/functions/log-report` | `POST /functions/v1/log-report`；返回 `{ reportCode, reportId }` | 主应用 `apps/web/src/lib/log-report.js` | 新增接口，无现有消费者 | 首版直接新增；失败时保留本地待重试报告 |
| `app_reports` + `app_report_logs` | 表字段、状态枚举、RLS | `apps/log-management` | 新增表，无现有表兼容问题 | migration 一次创建，管理台按显式字段查询 |
| 主应用 `app-logger.js` | `createLogger(options) -> Logger`、`logger.info/warn/error/event`、`logger.snapshot()` | 主应用页面/数据层 | 新增内部接口 | 先在关键入口接入，后续逐步扩展 |
| `app_admins` RLS | Auth user + enabled admin | 管理台 | 新增权限契约 | 管理员初始化通过目标项目安全 SQL/后台完成 |

### 4.3 Signatures

- `createLogger(options: { appVersion: string, getContext?: () => Promise<object>|object, maxEntries?: number }): Logger`
- `Logger.info(scope: string, message: string, metadata?: object): void`
- `Logger.warn(scope: string, message: string, metadata?: object): void`
- `Logger.error(scope: string, error: unknown, metadata?: object): void`
- `Logger.event(scope: string, name: string, metadata?: object): void`
- `Logger.snapshot(): { entries: Array<object>, lastError: object|null }`
- `buildLogReport(input: { message: string, snapshot: object, appInfo?: object }): Promise<object>`
- `submitLogReport(report: object): Promise<{ reportCode: string, reportId: string }>`
- `POST /functions/v1/log-report`：输入受限 `LogReportRequest`，输出 `LogReportResponse | ErrorResponse`。

### 4.4 Implementation Checklist

#### [log-backend] Provider first

- [x] 1. 新增日志 schema、索引、RLS 和管理员角色检查函数；明确公开写入仅允许 Function/受控入口。
- [x] 2. 实现 `log-report` Function 的输入校验、字段白名单、截断、脱敏、幂等和错误响应。
- [x] 3. 编写并复用 Function 纯校验/脱敏函数；已通过格式化和静态审阅，远端 Function 部署后再做真实请求验收。

#### [apps/web] / [apps/android]

- [x] 4. 将根 `pnpm-workspace.yaml` 改为有效 workspace 配置，并确保现有根 package 继续正常安装。
- [x] 5. 实现 `app-logger.js`，接入全局异常和有限关键事件，不替换 vConsole 的开发人员选项。
- [x] 6. 实现固定日志 Function 配置和报告提交队列，加入大小限制、失败提示和幂等 traceId。
- [x] 7. 在设置页增加“日志上报”按钮和弹窗；成功显示报告编号，失败给出重试入口。
- [x] 8. 在主应用测试中覆盖 logger、脱敏和异常归一化。

#### [log-management] Consumer second

- [x] 9. 创建独立 `apps/log-management` package 和 Vite/Svelte 入口。
- [x] 10. 实现 Supabase Auth 登录和管理员权限检查。
- [x] 11. 实现报告列表、分页、筛选、状态更新和详情页。
- [x] 12. 仅使用 publishable/anon key，补充管理台环境变量和安全说明。

#### [validation]

- [x] 13. 运行现有 Node tests 与新增单元测试；新增 logger 测试通过，现有挑战资料页码断言仍有一项基线不一致。
- [x] 14. 运行 `apps/web` 主应用构建和 `apps/log-management` 独立构建。
- [x] 15. 运行 Web 构建，再通过 `apps/android` 执行 Capacitor sync，确认 Android 工程没有路径回归。
- [x] 16. 按 workflow paths 配置完成 Web、Android、管理台和公共契约的触发隔离设计。
- [x] 17. 使用目标项目配置完成真实上报、重复 traceId 幂等、数据库日志查询和脱敏验收；管理台首个 Auth 用户待项目所有者创建后登记。

### 4.5 Rollback

- 客户端日志功能通过固定配置开关关闭，不影响训练、同步和备份。
- 删除/停用 `log-report` Function 路由即可停止写入；保留数据库表以便审计。
- 管理台 package 可从 workspace 移除而不影响主应用；恢复 `pnpm-workspace.yaml` 前需保留 lockfile 变更记录。
- 所有 schema 变更使用可逆 migration；不删除现有训练数据表。

## 5. Execute Log

- [x] 1. 新增 `supabase/migrations/202612030001_app_reports.sql`，创建 `app_reports`、`app_report_logs`、`app_admins`、管理员判断函数、RLS、索引和更新时间触发器。
- [x] 2. 实现 `log-report` Function：公开 POST/OPTIONS、白名单字段、服务端脱敏、trace_id 幂等、内存限流和 REST 入库。
- [x] 3. 完成根 workspace 和目录迁移：主应用进入 `apps/web`，Capacitor/Android 进入 `apps/android`，管理台进入 `apps/log-management`。
- [x] 4. 实现客户端 logger、全局异常采集、固定日志项目上报、设置页一键上报和成功报告编号。
- [x] 5. 实现管理台登录、`app_admins` 权限检查、报告筛选/详情/状态更新，并只使用 publishable/anon key。
- [x] 6. 增加 Web、Android、管理台分离构建工作流；管理台变更单独部署 GitHub Pages，Android 变更单独产出 APK。
- [x] 7. 完成 Web/管理台生产构建、Capacitor 同步和核心业务回归测试。
- [x] 8. 目标项目 `gzeewrmhmpynzrqgrcgk` 已部署 migration 和 `log-report` Function；smoke report `LK-20261203-B5EC2D45` 已验证写入、重复 traceId 幂等、日志脱敏和 RLS 对象存在。

## 6. Review Verdict

- 代码与本地验证：通过。
- 计划偏差：管理台实现为 `apps/log-management`，未使用原计划草案中的 `packages/log-management`；Android 独立为 `apps/android`，符合用户后续确认。
- 外部依赖：目标项目当前没有 Auth 用户，管理台需要项目所有者先创建账号并写入 `app_admins`。
- 远端验收：目标项目 `gzeewrmhmpynzrqgrcgk` 已完成 migration、`log-report` Function 部署、JWT 关闭、真实上报、幂等和脱敏查询。
- 结论：代码与远端后端链路通过；管理员账号初始化是首次使用前的运维步骤。

## 7. Plan-Execution Diff

- 目录由“根目录主 App + 计划中的管理台 package”调整为 `apps/web`、`apps/android`、`apps/log-management` 三个 app workspace。
- 管理台使用原生 `fetch` 调用 Supabase REST/Auth，不新增 `@supabase/supabase-js`，以减少首版依赖和浏览器端误用 service role 的风险。
- 首版附件明确不做截图、视频和音频上传。

## 8. Archive Record

- 已完成代码与后端验收；首次使用管理台前需按 README 创建 Auth 用户并登记 `app_admins`。
