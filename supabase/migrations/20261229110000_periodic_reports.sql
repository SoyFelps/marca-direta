-- Resumos periódicos: consulta única usada pelo Telegram e, depois, pelo dashboard.

-- Data em que o resultado do lead foi marcado (preenchida sozinha; pode ser corrigida à mão).
alter table public.leads add column outcome_at timestamptz;

create function public.set_outcome_at()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if NEW.outcome is distinct from OLD.outcome and NEW.outcome_at is not distinct from OLD.outcome_at then
    NEW.outcome_at := now();
  end if;
  return NEW;
end;
$function$;
revoke execute on function public.set_outcome_at() from public, anon, authenticated;
create trigger leads_set_outcome_at before update of outcome on public.leads
for each row execute function public.set_outcome_at();

-- periodo: 'semana' (segunda a domingo), 'mes' ou 'tudo'. atras: 0 = atual, 1 = anterior, 2 = o antes dele.
create function public.resumo_periodo(periodo text, atras integer default 0)
returns jsonb
language sql
stable
set search_path = ''
as $function$
with lim as (
  select
    case periodo
      when 'semana' then date_trunc('week', now() at time zone 'America/Sao_Paulo') - atras * interval '1 week'
      when 'mes' then date_trunc('month', now() at time zone 'America/Sao_Paulo') - atras * interval '1 month'
      when 'tudo' then timestamp '2026-01-01' end as ini,
    case periodo
      when 'semana' then date_trunc('week', now() at time zone 'America/Sao_Paulo') - (atras - 1) * interval '1 week'
      when 'mes' then date_trunc('month', now() at time zone 'America/Sao_Paulo') - (atras - 1) * interval '1 month'
      when 'tudo' then timestamp '2100-01-01' end as fim
),
ev as (
  select e.* from public.site_events e, lim
  where e.hour >= lim.ini at time zone 'America/Sao_Paulo' and e.hour < lim.fim at time zone 'America/Sao_Paulo'
    and e.page <> '/teste-publicacao'
),
ld as (select r.* from public.relatorio_leads r, lim where r.data >= lim.ini and r.data < lim.fim),
fechados as (
  select l.sale_value from public.leads l, lim
  where l.outcome = 'fechou' and l.company_name !~* '^(teste|testnew)'
    and coalesce(l.outcome_at, l.created_at) >= lim.ini at time zone 'America/Sao_Paulo'
    and coalesce(l.outcome_at, l.created_at) < lim.fim at time zone 'America/Sao_Paulo'
)
select jsonb_build_object(
  'inicio', lim.ini::date,
  'fim', (lim.fim - interval '1 day')::date,
  'visitas', (select count(*) from ev where event = 'page_view'),
  'origem', (select coalesce(jsonb_object_agg(k, n), '{}') from
    (select source k, count(*) n from ev where event = 'page_view' and source <> 'interno' group by 1) s),
  'aparelho', (select coalesce(jsonb_object_agg(k, n), '{}') from
    (select device k, count(*) n from ev where event = 'page_view' group by 1) s),
  'funil', (select jsonb_build_object(
      'abriram', count(*) filter (where event = 'page_view' and page = '/#contato'),
      'marca', count(*) filter (where event = 'form_step' and detail = '2'),
      'ramo', count(*) filter (where event = 'form_step' and detail = '3'),
      'nome', count(*) filter (where event = 'form_step' and detail = '4'),
      'enviaram', count(*) filter (where event = 'form_submit'),
      'whatsapp_direto', count(*) filter (where event = 'whatsapp_click' and detail <> 'pos-formulario')) from ev),
  'leads', (select count(*) from ld),
  'leads_estado', (select coalesce(jsonb_object_agg(k, n), '{}') from (select estado k, count(*) n from ld group by 1) s),
  'leads_origem', (select coalesce(jsonb_object_agg(k, n), '{}') from (select origem k, count(*) n from ld group by 1) s),
  'fecharam', (select count(*) from fechados),
  'receita', (select coalesce(sum(sale_value), 0) from fechados),
  'sem_resultado', (select count(*) from public.relatorio_leads where resultado = 'novo')
) from lim;
$function$;
revoke execute on function public.resumo_periodo(text, integer) from public, anon, authenticated;
grant execute on function public.resumo_periodo(text, integer) to service_role;

-- Garante um único envio por período, mesmo que a função seja chamada várias vezes.
create table public.report_log (
  period       text not null check (period in ('semana', 'mes')),
  period_start date not null,
  created_at   timestamptz not null default now(),
  primary key (period, period_start)
);
alter table public.report_log enable row level security;
revoke all on public.report_log from anon, authenticated;

-- Segunda-feira e dia 1º, às 8h de Brasília (11h UTC). A chamada das 8h30 só envia se a das 8h falhou.
create extension if not exists pg_cron;
select cron.schedule('resumo-semanal', '0,30 11 * * 1', $$
  select net.http_post(
    url := 'https://xsnubphqakjyhoaeoufc.supabase.co/functions/v1/relatorio',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhzbnVicGhxYWtqeWhvYWVvdWZjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTEzMTY5OTYsImV4cCI6MjEwNjg5Mjk5Nn0.3B3C-G6jaR3GR2vebyhAQ_S6SbAL5insFD-kpcw_rp0'),
    body := '{"periodo":"semana"}'::jsonb, timeout_milliseconds := 30000);
$$);
select cron.schedule('resumo-mensal', '0,30 11 1 * *', $$
  select net.http_post(
    url := 'https://xsnubphqakjyhoaeoufc.supabase.co/functions/v1/relatorio',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhzbnVicGhxYWtqeWhvYWVvdWZjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTEzMTY5OTYsImV4cCI6MjEwNjg5Mjk5Nn0.3B3C-G6jaR3GR2vebyhAQ_S6SbAL5insFD-kpcw_rp0'),
    body := '{"periodo":"mes"}'::jsonb, timeout_milliseconds := 30000);
$$);
