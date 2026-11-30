-- ============================================================================
--  Web › Asistente: mensaje para cuando el asistente no puede responder
-- ----------------------------------------------------------------------------
--  Columna web_asistente.mensaje_limite (editable en Web › Asistente): lo que
--  dice el chat al llegar a un límite o si la IA falla (la web lo añade a la
--  respuesta de las preguntas frecuentes), y lo que la IA añade cuando no sabe
--  algo. {whatsapp} se cambia por el WhatsApp de la oficina (Web › Contenido ›
--  Datos del negocio) con su enlace; {telefono}, por el teléfono de la oficina.
--  web_asistente_reservar() devuelve también el mensaje.
--
--  Vuelta atrás: supabase/rollbacks/20261130120000_web_asistente_mensaje_ROLLBACK.sql.
-- ============================================================================

alter table public.web_asistente add column if not exists mensaje_limite text not null
  default 'Si tienes más dudas, pregúntanos por WhatsApp a la oficina: {whatsapp}'
  check (char_length(btrim(mensaje_limite)) between 1 and 500);
comment on column public.web_asistente.mensaje_limite is
  'Mensaje si el asistente no puede responder (límite, fallo o no lo sabe). {whatsapp} = WhatsApp de la oficina con enlace; '
  '{telefono} = teléfono de la oficina.';
grant update (mensaje_limite) on public.web_asistente to authenticated;

-- (20261130120000) Igual que antes, pero todas las respuestas llevan mensaje_limite. Devuelve:
--   {ok:false, motivo:'apagado'}                         (no apunta nada)
--   {ok:false, motivo:'limite_ip'|'limite_dia'|'limite_gasto'}  (lo apunta)
--   {ok:true, id, modelo, instrucciones}                  (apunta 'ia'; si falla, web_asistente_marcar(id,'error'))
-- Con p_prueba (botón «Probar» del panel, ya autorizado por la función) no mira el encendido ni los límites.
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

-- Las peticiones siguen sin auditoría (datos derivados), también si se reinstala la auditoría.
drop trigger if exists trg_auditoria on public.web_asistente_peticiones;
