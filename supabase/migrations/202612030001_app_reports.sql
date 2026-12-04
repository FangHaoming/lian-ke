-- 固定日志项目使用的用户问题报告与管理台查询表。
-- 此 migration 需要显式应用到日志项目，不要依赖 supabase/.temp 当前 link。

create schema if not exists private;

create table if not exists public.app_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'admin' check (role in ('admin', 'viewer')),
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.app_reports (
  id uuid primary key default gen_random_uuid(),
  report_code text not null unique,
  trace_id text not null unique,
  user_id uuid references auth.users(id) on delete set null,
  message text not null check (char_length(message) between 1 and 4000),
  status text not null default 'new' check (status in ('new', 'investigating', 'resolved', 'ignored')),
  app_version text not null default 'unknown',
  platform text not null default 'unknown',
  os_version text not null default 'unknown',
  device text not null default 'unknown',
  page text not null default 'unknown',
  context jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.app_report_logs (
  id bigint generated always as identity primary key,
  report_id uuid not null references public.app_reports(id) on delete cascade,
  level text not null check (level in ('debug', 'info', 'warn', 'error')),
  occurred_at timestamptz not null,
  scope text not null default 'app',
  message text not null,
  metadata jsonb not null default '{}'::jsonb
);

create index if not exists app_reports_created_at_idx on public.app_reports (created_at desc);
create index if not exists app_reports_status_created_at_idx on public.app_reports (status, created_at desc);
create index if not exists app_reports_app_version_idx on public.app_reports (app_version);
create index if not exists app_report_logs_report_id_occurred_at_idx
  on public.app_report_logs (report_id, occurred_at desc);

create or replace function private.is_app_log_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.app_admins
    where user_id = (select auth.uid())
      and enabled = true
  );
$$;

revoke all on function private.is_app_log_admin() from public;
grant execute on function private.is_app_log_admin() to authenticated;

create or replace function public.touch_app_report_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists app_reports_touch_updated_at on public.app_reports;
create trigger app_reports_touch_updated_at
before update on public.app_reports
for each row execute function public.touch_app_report_updated_at();

alter table public.app_admins enable row level security;
alter table public.app_reports enable row level security;
alter table public.app_report_logs enable row level security;

revoke all on table public.app_admins, public.app_reports, public.app_report_logs from anon, authenticated;
grant select on table public.app_admins to authenticated;
grant select, update on table public.app_reports to authenticated;
grant select on table public.app_report_logs to authenticated;

drop policy if exists "app admins read own row" on public.app_admins;
create policy "app admins read own row"
on public.app_admins
for select
to authenticated
using (user_id = (select auth.uid()));

drop policy if exists "app admins read reports" on public.app_reports;
create policy "app admins read reports"
on public.app_reports
for select
to authenticated
using ((select private.is_app_log_admin()));

drop policy if exists "app admins update reports" on public.app_reports;
create policy "app admins update reports"
on public.app_reports
for update
to authenticated
using ((select private.is_app_log_admin()))
with check ((select private.is_app_log_admin()));

drop policy if exists "app admins read report logs" on public.app_report_logs;
create policy "app admins read report logs"
on public.app_report_logs
for select
to authenticated
using ((select private.is_app_log_admin()));

notify pgrst, 'reload schema';
