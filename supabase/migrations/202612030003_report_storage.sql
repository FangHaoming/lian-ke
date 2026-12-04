alter table public.app_reports
  add column if not exists storage jsonb not null default '{}'::jsonb;

notify pgrst, 'reload schema';
