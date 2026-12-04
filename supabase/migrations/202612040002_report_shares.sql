create table if not exists public.app_report_shares (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.app_reports(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  last_accessed_at timestamptz
);

create index if not exists app_report_shares_report_id_idx
  on public.app_report_shares (report_id);
create index if not exists app_report_shares_expires_at_idx
  on public.app_report_shares (expires_at);

alter table public.app_report_shares enable row level security;
revoke all on table public.app_report_shares from anon, authenticated;

notify pgrst, 'reload schema';
