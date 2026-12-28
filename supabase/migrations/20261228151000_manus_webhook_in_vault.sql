-- O endereço do webhook do Manus sai do código (repositório público) e passa a ficar no Vault,
-- no segredo "manus_webhook_url". Para trocar o endereço, no SQL Editor:
--   select vault.update_secret(
--     (select id from vault.secrets where name = 'manus_webhook_url'), 'NOVO_ENDERECO');

-- Copia para o Vault o endereço que a função atual usa, para o Manus não parar durante a troca.
do $$
declare
  current_url text;
begin
  if not exists (select 1 from vault.secrets where name = 'manus_webhook_url') then
    select substring(prosrc from 'https://api\.manus\.im/[A-Za-z0-9/_-]+')
      into current_url
      from pg_proc
      where oid = 'public.research_lead_on_insert()'::regprocedure;
    if current_url is null then
      raise exception 'Endereço do Manus não encontrado na função atual';
    end if;
    perform vault.create_secret(current_url, 'manus_webhook_url', 'Webhook da pesquisa de anterioridade no Manus');
  end if;
end;
$$;

create or replace function public.research_lead_on_insert()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $function$
declare
  webhook_url text;
begin
  select decrypted_secret into webhook_url
    from vault.decrypted_secrets
    where name = 'manus_webhook_url';

  if webhook_url is null then
    raise warning 'manus_webhook_url não configurado; pesquisa do Manus não acionada';
    return NEW;
  end if;

  perform net.http_post(
    url := webhook_url,
    headers := jsonb_build_object('Content-Type', 'application/json'),
    body := jsonb_build_object(
      'type', 'INSERT',
      'table', 'leads',
      'schema', 'public',
      'record', to_jsonb(NEW)
    )
  );
  return NEW;
exception when others then
  -- Falha ao acionar o Manus nunca pode impedir o lead de ser salvo.
  raise warning 'Manus não acionado: %', sqlerrm;
  return NEW;
end;
$function$;

revoke execute on function public.research_lead_on_insert() from public, anon, authenticated;
