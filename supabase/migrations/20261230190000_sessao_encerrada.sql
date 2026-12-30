-- Uma sessão encerrada perde o acesso na hora, sem esperar o token vencer.
create or replace function public.painel_exigir_acesso()
returns void language plpgsql stable security definer set search_path = '' as $function$
begin
  if coalesce(auth.jwt() ->> 'aal', '') <> 'aal2'
    or not exists (select 1 from public.painel_admins a where a.user_id = auth.uid())
    or not exists (select 1 from auth.sessions s where s.id = (auth.jwt() ->> 'session_id')::uuid and s.user_id = auth.uid()) then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
end;
$function$;
