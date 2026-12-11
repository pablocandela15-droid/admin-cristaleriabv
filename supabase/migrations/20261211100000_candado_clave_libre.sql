-- ============================================================================
--  Candado de «Ventas»: poner la contraseña fallaba y la contraseña, libre — 11/12/2026
-- ----------------------------------------------------------------------------
--  1) Arreglo. Al poner (o quitar) la contraseña salía «DELETE requires a WHERE
--     clause»: en Supabase, las peticiones del panel llevan cargada la extensión
--     safeupdate, que rechaza un DELETE sin WHERE, y candado_poner_clave() vaciaba
--     así private.candado_desbloqueos. No se podía poner ninguna contraseña.
--     Ahora ese borrado lleva su WHERE. (PGlite, donde corren las pruebas, no
--     tiene safeupdate: scripts/test-candado-ventas.mjs revisa desde hoy que
--     ninguna función de Ventas, ContaGlass o el candado borre o actualice sin WHERE.)
--
--  2) Pedido por el dueño: la contraseña puede llevar cualquier carácter y ser
--     como se quiera. Se quita el mínimo de 8 caracteres y el tope de 72. bcrypt
--     solo mira los primeros 72 bytes, así que una más larga se resume antes con
--     SHA-256 (private.candado_entrada) para que cuente entera. Queda un tope
--     técnico de 1000 caracteres. Vacía sigue significando «quitar la contraseña».
--
--  Vuelta atrás: supabase/rollbacks/20261211100000_candado_clave_libre_ROLLBACK.sql.
-- ============================================================================

-- Lo que se le da a bcrypt: la contraseña tal cual o, si pasa de 72 bytes, su resumen SHA-256.
create or replace function private.candado_entrada(p_clave text)
returns text language sql immutable set search_path = ''
as $$
  select case when octet_length(p_clave) > 72
              then 'sha256:' || encode(extensions.digest(convert_to(p_clave, 'UTF8'), 'sha256'), 'hex')
              else p_clave end
$$;
revoke all on function private.candado_entrada(text) from public, anon, authenticated;

create or replace function public.candado_desbloquear(p_clave text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_hash text;
  v_fallos integer;
  v_espera integer;
begin
  perform private.candado_exigir_sesion();
  if not private.candado_tiene_permiso() then
    raise exception 'candado_sin_permiso: no tienes permiso en FactuGlass ni en ContaGlass' using errcode = '42501';
  end if;
  select hash into v_hash from private.candado_ventas where id = 1;
  if v_hash is null then
    return jsonb_build_object('ok', true);
  end if;
  select f.fallos, f.espera into v_fallos, v_espera from private.candado_fallos() f;
  if v_fallos >= 5 then
    if not exists (select 1 from private.candado_accesos a
                    where a.user_id = auth.uid() and a.evento = 'bloqueo_por_intentos' and a.en > clock_timestamp() - interval '15 minutes') then
      perform private.candado_anotar('bloqueo_por_intentos');
    end if;
    return jsonb_build_object('ok', false, 'motivo', 'espera', 'minutos', v_espera);
  end if;
  if p_clave is null or char_length(p_clave) > 1000 or v_hash is distinct from extensions.crypt(private.candado_entrada(p_clave), v_hash) then
    perform private.candado_anotar('intento_fallido');
    return jsonb_build_object('ok', false, 'motivo', 'clave', 'quedan', 4 - v_fallos);
  end if;
  perform private.candado_abrir_sesion();
  perform private.candado_anotar('desbloqueo');
  return jsonb_build_object('ok', true);
end;
$$;

-- Pone, cambia o quita (p_nueva vacía) la contraseña. Solo el super admin; si ya hay una, hay que escribirla.
create or replace function public.candado_poner_clave(p_nueva text, p_actual text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_hash text;
  v_fallos integer;
  v_espera integer;
  v_nueva text := coalesce(p_nueva, '');
begin
  perform private.candado_exigir_sesion();
  if not coalesce(public.is_super_admin(auth.uid()), false) then
    raise exception 'candado_solo_super_admin: la contraseña de «Ventas» la pone el super admin' using errcode = '42501';
  end if;
  select hash into v_hash from private.candado_ventas where id = 1;
  if v_hash is not null then
    select f.fallos, f.espera into v_fallos, v_espera from private.candado_fallos() f;
    if v_fallos >= 5 then
      return jsonb_build_object('ok', false, 'motivo', 'espera', 'minutos', v_espera);
    end if;
    if p_actual is null or char_length(p_actual) > 1000 or v_hash is distinct from extensions.crypt(private.candado_entrada(p_actual), v_hash) then
      perform private.candado_anotar('intento_fallido', jsonb_build_object('donde', 'cambio_de_clave'));
      return jsonb_build_object('ok', false, 'motivo', 'clave', 'quedan', 4 - v_fallos);
    end if;
  end if;
  if v_nueva = '' then
    if v_hash is null then
      return jsonb_build_object('ok', true);
    end if;
    update private.candado_ventas set hash = null, actualizado_en = clock_timestamp(), actualizado_por = auth.uid() where id = 1;
    -- Con WHERE: safeupdate (cargada en las peticiones del panel) rechaza un DELETE sin él.
    delete from private.candado_desbloqueos where true;
    perform private.candado_anotar('clave_quitada');
    return jsonb_build_object('ok', true);
  end if;
  if char_length(v_nueva) > 1000 then
    raise exception 'candado_clave_larga: la contraseña no puede pasar de 1000 caracteres' using errcode = '22023';
  end if;
  insert into private.candado_ventas (id, hash, actualizado_en, actualizado_por)
  values (1, extensions.crypt(private.candado_entrada(v_nueva), extensions.gen_salt('bf', 10)), clock_timestamp(), auth.uid())
  on conflict (id) do update set hash = excluded.hash, actualizado_en = excluded.actualizado_en, actualizado_por = excluded.actualizado_por;
  -- Las demás sesiones abiertas vuelven a pedirla; la de quien la acaba de poner queda abierta.
  delete from private.candado_desbloqueos where true;
  perform private.candado_abrir_sesion();
  perform private.candado_anotar(case when v_hash is null then 'clave_puesta' else 'clave_cambiada' end);
  return jsonb_build_object('ok', true);
end;
$$;
