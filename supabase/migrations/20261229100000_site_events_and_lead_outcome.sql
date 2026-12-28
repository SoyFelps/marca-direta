-- 1) Contador anônimo de uso do site. Sem IP, sem identificador e com a hora arredondada,
--    para que nenhum registro possa ser ligado a uma pessoa ou a um lead.
create table public.site_events (
  id      bigint generated always as identity primary key,
  hour    timestamptz not null default date_trunc('hour', now()),
  event   text not null check (event in ('page_view', 'form_step', 'form_submit', 'lead_saved', 'whatsapp_click', 'video_play')),
  detail  text not null default '' check (length(detail) <= 40),
  page    text not null default '/' check (length(page) <= 120),
  source  text not null default 'direto' check (length(source) <= 40),
  device  text not null default 'outro' check (device in ('android', 'iphone', 'computador', 'outro'))
);
create index site_events_hour_idx on public.site_events (hour);
alter table public.site_events enable row level security;
revoke all on public.site_events from anon, authenticated;

-- 2) Resultado de cada lead: aparece como lista de opções na tabela leads do painel.
create type public.lead_outcome as enum
  ('novo', 'em_conversa', 'reuniao', 'fechou', 'sumiu', 'sem_condicao', 'so_consulta_gratis', 'nao_respondeu');
alter table public.leads
  add column outcome public.lead_outcome not null default 'novo',
  add column sale_value numeric(10, 2);

-- 3) Relatórios (só para o painel).
-- Uma linha por lead real, sem nome nem contato, com estado (pelo DDD), aparelho e origem.
create view public.relatorio_leads with (security_invoker = true) as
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
  l.sale_value as valor
from public.leads l
where l.company_name !~* '^(teste|testnew)';

create view public.relatorio_conversao with (security_invoker = true) as
select g.dimensao, g.valor, count(*) as leads,
  count(*) filter (where r.resultado = 'fechou') as fecharam,
  round(100.0 * count(*) filter (where r.resultado = 'fechou') / count(*), 1) as pct_fechou,
  coalesce(sum(r.valor) filter (where r.resultado = 'fechou'), 0) as receita
from public.relatorio_leads r
cross join lateral (values ('estado', r.estado), ('aparelho', r.aparelho), ('origem', r.origem)) as g(dimensao, valor)
group by g.dimensao, g.valor
order by g.dimensao, leads desc;

-- Funil dos últimos 30 dias, por origem e aparelho.
create view public.relatorio_funil with (security_invoker = true) as
select source as origem, device as aparelho,
  count(*) filter (where event = 'page_view') as paginas_vistas,
  count(*) filter (where event = 'page_view' and page = '/#contato') as abriram_formulario,
  count(*) filter (where event = 'form_step' and detail = '2') as informaram_marca,
  count(*) filter (where event = 'form_step' and detail = '3') as informaram_ramo,
  count(*) filter (where event = 'form_step' and detail = '4') as informaram_nome,
  count(*) filter (where event = 'form_submit') as enviaram,
  count(*) filter (where event = 'lead_saved') as leads_salvos,
  count(*) filter (where event = 'whatsapp_click' and detail <> 'pos-formulario') as whatsapp_direto
from public.site_events
where hour > now() - interval '30 days'
group by source, device
order by paginas_vistas desc;

revoke all on public.relatorio_leads, public.relatorio_conversao, public.relatorio_funil from anon, authenticated;
