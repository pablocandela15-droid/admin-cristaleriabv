-- ============================================================================
--  Vuelta atrás de 20261202230000_chat_fotos_conocimiento.sql
-- ----------------------------------------------------------------------------
--  Quita las fotos del chat de la web: la tabla chat_fotos_conocimiento, los
--  ajustes fotos_fuente / fotos_catalogos y web_fotos_catalogos(), y deja
--  web_asistente_reservar() como en 20261130120000. La función web-chat sigue
--  funcionando: sin esos ajustes no enseña fotos.
-- ============================================================================

create or replace function public.web_asistente_reservar(p_ip_hash text, p_prueba boolean default false)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_cfg public.web_asistente;
  v_n   integer;
  v_id  bigint;
begin
  if p_ip_hash is null or char_length(p_ip_hash) not between 16 and 128 then
    raise exception 'Huella de IP no válida' using errcode = '22023';
  end if;
  select * into v_cfg from public.web_asistente where id = 1;
  if not found then
    return jsonb_build_object('ok', false, 'motivo', 'apagado');
  end if;

  if coalesce(p_prueba, false) then
    insert into public.web_asistente_peticiones (ip_hash, resultado) values (p_ip_hash, 'prueba') returning id into v_id;
    return jsonb_build_object('ok', true, 'id', v_id, 'modelo', v_cfg.modelo, 'instrucciones', v_cfg.instrucciones,
                              'mensaje_limite', v_cfg.mensaje_limite);
  end if;

  if not v_cfg.activo then
    return jsonb_build_object('ok', false, 'motivo', 'apagado');
  end if;

  -- Limpieza barata: lo de hace más de 90 días.
  delete from public.web_asistente_peticiones where creado_en < now() - interval '90 days';

  select count(*) into v_n from public.web_asistente_peticiones
   where ip_hash = p_ip_hash and resultado in ('ia', 'error') and creado_en > now() - interval '1 hour';
  if v_n >= v_cfg.max_mensajes_ip_hora then
    insert into public.web_asistente_peticiones (ip_hash, resultado) values (p_ip_hash, 'limite_ip');
    return jsonb_build_object('ok', false, 'motivo', 'limite_ip', 'mensaje_limite', v_cfg.mensaje_limite);
  end if;

  select count(*) into v_n from public.web_asistente_peticiones
   where resultado in ('ia', 'error') and creado_en >= public.web_asistente_inicio('day');
  if v_n >= v_cfg.max_mensajes_dia then
    insert into public.web_asistente_peticiones (ip_hash, resultado) values (p_ip_hash, 'limite_dia');
    return jsonb_build_object('ok', false, 'motivo', 'limite_dia', 'mensaje_limite', v_cfg.mensaje_limite);
  end if;

  if public.web_asistente_gasto_mes() >= v_cfg.gasto_max_mes_usd then
    insert into public.web_asistente_peticiones (ip_hash, resultado) values (p_ip_hash, 'limite_gasto');
    return jsonb_build_object('ok', false, 'motivo', 'limite_gasto', 'mensaje_limite', v_cfg.mensaje_limite);
  end if;

  insert into public.web_asistente_peticiones (ip_hash, resultado) values (p_ip_hash, 'ia') returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'modelo', v_cfg.modelo, 'instrucciones', v_cfg.instrucciones,
                              'mensaje_limite', v_cfg.mensaje_limite);
end;
$$;

revoke all on function public.web_asistente_reservar(text, boolean) from public, anon, authenticated;
grant execute on function public.web_asistente_reservar(text, boolean) to service_role;

drop function if exists public.web_fotos_catalogos();
alter table public.web_asistente drop column if exists fotos_catalogos;
alter table public.web_asistente drop column if exists fotos_fuente;
drop table if exists public.chat_fotos_conocimiento;
