-- 将日志事件拆分为可查询的 Console / Network 结构化字段。

alter table public.app_report_logs
  add column if not exists event_type text not null default 'app',
  add column if not exists request_method text,
  add column if not exists request_url text,
  add column if not exists status_code integer,
  add column if not exists duration_ms integer,
  add column if not exists request_headers jsonb not null default '{}'::jsonb,
  add column if not exists request_payload jsonb,
  add column if not exists response_headers jsonb not null default '{}'::jsonb,
  add column if not exists response_body jsonb,
  add column if not exists console_method text,
  add column if not exists console_args jsonb,
  add column if not exists stack text,
  add column if not exists source jsonb;

alter table public.app_report_logs
  drop constraint if exists app_report_logs_event_type_check;

alter table public.app_report_logs
  add constraint app_report_logs_event_type_check
  check (event_type in ('app', 'console', 'network'));

create index if not exists app_report_logs_event_type_idx
  on public.app_report_logs (report_id, event_type, occurred_at desc);

notify pgrst, 'reload schema';
