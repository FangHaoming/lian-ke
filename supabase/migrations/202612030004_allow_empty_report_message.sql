alter table public.app_reports
  drop constraint if exists app_reports_message_check;

alter table public.app_reports
  add constraint app_reports_message_check
  check (char_length(message) between 0 and 4000);
