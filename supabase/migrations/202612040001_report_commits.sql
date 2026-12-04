alter table public.app_reports
  add column if not exists current_commit text not null default 'unknown',
  add column if not exists update_commit text;

create index if not exists app_reports_current_commit_idx
  on public.app_reports (current_commit);

notify pgrst, 'reload schema';
