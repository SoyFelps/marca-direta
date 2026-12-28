-- Código do lead (vai na mensagem do WhatsApp) e resultado estruturado da consulta rápida ao INPI.
alter table public.leads
  add column if not exists code text,
  add column if not exists research_result jsonb;

create unique index if not exists leads_code_key on public.leads (code);

-- Leads anteriores não passaram pela consulta rápida e não devem ser reprocessados.
update public.leads set research_status = 'not_requested' where research_status = 'pending';

-- Roda junto com o Manus (trigger leads_research_lead), que continua fazendo a pesquisa detalhada.
create or replace function public.quick_search_on_lead()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $function$
begin
  perform net.http_post(
    url := 'https://xsnubphqakjyhoaeoufc.supabase.co/functions/v1/research-lead',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhzbnVicGhxYWtqeWhvYWVvdWZjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTEzMTY5OTYsImV4cCI6MjEwNjg5Mjk5Nn0.3B3C-G6jaR3GR2vebyhAQ_S6SbAL5insFD-kpcw_rp0',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhzbnVicGhxYWtqeWhvYWVvdWZjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTEzMTY5OTYsImV4cCI6MjEwNjg5Mjk5Nn0.3B3C-G6jaR3GR2vebyhAQ_S6SbAL5insFD-kpcw_rp0'
    ),
    body := jsonb_build_object('record', jsonb_build_object('id', NEW.id)),
    timeout_milliseconds := 40000
  );
  return NEW;
end;
$function$;

revoke execute on function public.quick_search_on_lead() from public, anon, authenticated;

drop trigger if exists leads_quick_search on public.leads;
create trigger leads_quick_search
after insert on public.leads
for each row execute function public.quick_search_on_lead();
