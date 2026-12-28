-- Dashboard (/painel): só a pessoa autorizada, e só depois do código do 2FA, lê ou altera os leads.

-- Quem pode entrar. A linha é incluída à mão; ninguém tem acesso pela API.
create table public.painel_admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);
alter table public.painel_admins enable row level security;
revoke all on public.painel_admins from anon, authenticated;

-- aal2 = sessão confirmada com senha e código do aplicativo.
create function public.painel_exigir_acesso()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if coalesce(auth.jwt() ->> 'aal', '') <> 'aal2'
    or not exists (select 1 from public.painel_admins a where a.user_id = auth.uid()) then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
end;
$function$;
revoke execute on function public.painel_exigir_acesso() from public, anon, authenticated;

create or replace view public.relatorio_leads with (security_invoker = true) as
select
  l.created_at at time zone 'America/Sao_Paulo' as data,
  l.industry as ramo,
  case substring(l.whatsapp from '\((\d{2})\)')
    when '11' then 'SP' when '12' then 'SP' when '13' then 'SP' when '14' then 'SP' when '15' then 'SP'
    when '16' then 'SP' when '17' then 'SP' when '18' then 'SP' when '19' then 'SP'
    when '21' then 'RJ' when '22' then 'RJ' when '24' then 'RJ' when '27' then 'ES' when '28' then 'ES'
    when '31' then 'MG' when '32' then 'MG' when '33' then 'MG' when '34' then 'MG' when '35' then 'MG'
    when '37' then 'MG' when '38' then 'MG'
    when '41' then 'PR' when '42' then 'PR' when '43' then 'PR' when '44' then 'PR' when '45' then 'PR' when '46' then 'PR'
    when '47' then 'SC' when '48' then 'SC' when '49' then 'SC'
    when '51' then 'RS' when '53' then 'RS' when '54' then 'RS' when '55' then 'RS'
    when '61' then 'DF' when '62' then 'GO' when '64' then 'GO' when '63' then 'TO' when '65' then 'MT' when '66' then 'MT'
    when '67' then 'MS' when '68' then 'AC' when '69' then 'RO'
    when '71' then 'BA' when '73' then 'BA' when '74' then 'BA' when '75' then 'BA' when '77' then 'BA' when '79' then 'SE'
    when '81' then 'PE' when '87' then 'PE' when '82' then 'AL' when '83' then 'PB' when '84' then 'RN'
    when '85' then 'CE' when '88' then 'CE' when '86' then 'PI' when '89' then 'PI'
    when '91' then 'PA' when '93' then 'PA' when '94' then 'PA' when '92' then 'AM' when '97' then 'AM'
    when '95' then 'RR' when '96' then 'AP' when '98' then 'MA' when '99' then 'MA'
    else '?' end as estado,
  case when l.user_agent ~* 'iphone|ipad' then 'iphone' when l.user_agent ~* 'android' then 'android'
       when l.user_agent ~* 'windows|macintosh|linux' then 'computador' else 'outro' end as aparelho,
  case when coalesce(l.gclid, '') <> '' then 'anuncio google' when l.source ~* 'google\.' then 'busca google'
       when l.source ~* 'instagram' then 'instagram' when coalesce(l.source, 'direct') = 'direct' then 'direto'
       else 'outro' end as origem,
  l.research_result ->> 'risk' as risco_inpi,
  l.outcome as resultado,
  l.sale_value as valor,
  l.id
from public.leads l
where l.company_name !~* '^(teste|testnew)';

-- Mesmo resumo do Telegram, agora para qualquer intervalo (horário de Brasília, fim não incluído).
create function public.resumo_intervalo(ini timestamp, fim timestamp)
returns jsonb
language sql
stable
set search_path = ''
as $function$
with lim as (select $1 as ini, $2 as fim),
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
revoke execute on function public.resumo_intervalo(timestamp, timestamp) from public, anon, authenticated;
grant execute on function public.resumo_intervalo(timestamp, timestamp) to service_role;

create or replace function public.resumo_periodo(periodo text, atras integer default 0)
returns jsonb
language sql
stable
set search_path = ''
as $function$
select case periodo
  when 'semana' then public.resumo_intervalo(
    date_trunc('week', now() at time zone 'America/Sao_Paulo') - atras * interval '1 week',
    date_trunc('week', now() at time zone 'America/Sao_Paulo') - (atras - 1) * interval '1 week')
  when 'mes' then public.resumo_intervalo(
    date_trunc('month', now() at time zone 'America/Sao_Paulo') - atras * interval '1 month',
    date_trunc('month', now() at time zone 'America/Sao_Paulo') - (atras - 1) * interval '1 month')
  when 'tudo' then public.resumo_intervalo(timestamp '2026-01-01', timestamp '2100-01-01')
end;
$function$;

create function public.painel_dados(periodo text, atras integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  agora timestamp := now() at time zone 'America/Sao_Paulo';
  passo interval := case periodo when 'semana' then interval '1 week' when 'mes' then interval '1 month' end;
  grao interval := case periodo when 'tudo' then interval '1 month' else interval '1 day' end;
  ini timestamp;
  fim timestamp;
  ini_ant timestamp;
begin
  perform public.painel_exigir_acesso();
  if periodo is null or periodo not in ('semana', 'mes', 'tudo') or atras is null or atras not between 0 and 520 then
    raise exception 'Período inválido' using errcode = '22023';
  end if;

  if periodo = 'tudo' then
    ini := coalesce((select date_trunc('month', min(r.data)) from public.relatorio_leads r), date_trunc('month', agora));
    fim := date_trunc('month', agora) + interval '1 month';
  else
    ini := date_trunc(case periodo when 'semana' then 'week' else 'month' end, agora) - atras * passo;
    fim := ini + passo;
    ini_ant := ini - passo;
  end if;

  return jsonb_build_object(
    'atual', public.resumo_intervalo(ini, fim),
    -- Período em andamento é comparado só com o mesmo trecho do anterior.
    'anterior', case when ini_ant is not null then
      public.resumo_intervalo(ini_ant, least(ini_ant + (least(agora, fim) - ini), ini)) end,
    'em_andamento', agora < fim,
    'serie', (
      select jsonb_agg(jsonb_build_object('dia', d::date,
        'leads', (select count(*) from public.relatorio_leads r where r.data >= d and r.data < d + grao),
        'visitas', (select count(*) from public.site_events e
          where e.event = 'page_view' and e.page <> '/teste-publicacao'
            and e.hour >= d at time zone 'America/Sao_Paulo'
            and e.hour < (d + grao) at time zone 'America/Sao_Paulo')) order by d)
      from generate_series(ini, fim - interval '1 day', grao) d),
    'perfil', (
      select coalesce(jsonb_agg(to_jsonb(p)), '[]') from (
        select g.dimensao, g.valor, count(*) as leads,
          count(*) filter (where r.resultado = 'fechou') as fecharam,
          coalesce(sum(r.valor) filter (where r.resultado = 'fechou'), 0) as receita
        from public.relatorio_leads r
        cross join lateral (values ('estado', r.estado), ('aparelho', r.aparelho), ('origem', r.origem)) as g(dimensao, valor)
        where r.data >= ini and r.data < fim
        group by g.dimensao, g.valor order by g.dimensao, count(*) desc, g.valor) p),
    'leads', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', l.id, 'data', r.data, 'codigo', l.code, 'marca', l.company_name, 'ramo', l.industry,
        'nome', l.contact_name, 'whatsapp', l.whatsapp, 'email', l.email, 'estado', r.estado,
        'aparelho', r.aparelho, 'origem', r.origem, 'risco', r.risco_inpi, 'resultado', l.outcome,
        'valor', l.sale_value, 'data_resultado', (l.outcome_at at time zone 'America/Sao_Paulo')::date
      ) order by l.created_at desc), '[]')
      from public.leads l join public.relatorio_leads r on r.id = l.id
      where r.data >= ini and r.data < fim));
end;
$function$;
revoke execute on function public.painel_dados(text, integer) from public, anon;
grant execute on function public.painel_dados(text, integer) to authenticated;

create function public.painel_marcar(lead uuid, resultado public.lead_outcome, valor numeric default null, data date default null)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform public.painel_exigir_acesso();
  if valor < 0 or valor > 1000000 or data < date '2026-01-01' or data > (now() at time zone 'America/Sao_Paulo')::date then
    raise exception 'Valor ou data inválidos' using errcode = '22023';
  end if;
  update public.leads set outcome = resultado, sale_value = case when resultado = 'fechou' then valor end where id = lead;
  if not found then
    raise exception 'Lead não encontrado' using errcode = 'P0002';
  end if;
  -- Separado do anterior: o gatilho de outcome preencheria a data de hoje.
  if resultado = 'novo' then
    update public.leads set outcome_at = null where id = lead;
  elsif data is not null then
    update public.leads set outcome_at = (data + time '12:00') at time zone 'America/Sao_Paulo' where id = lead;
  end if;
end;
$function$;
revoke execute on function public.painel_marcar(uuid, public.lead_outcome, numeric, date) from public, anon;
grant execute on function public.painel_marcar(uuid, public.lead_outcome, numeric, date) to authenticated;
