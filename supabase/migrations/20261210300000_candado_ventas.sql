-- ============================================================================
--  Candado de «Ventas» (FactuGlass y ContaGlass) — 10/12/2026
-- ----------------------------------------------------------------------------
--  Pedido por el dueño: en el menú, un módulo «Ventas» desplegable que pide una
--  contraseña extra antes de enseñar FactuGlass y ContaGlass, que se cierre
--  solo al rato de no usarse y que quede registro de quién entra.
--
--  Cómo funciona:
--   · Una sola contraseña para los dos módulos. La pone el super admin desde
--     el panel; aquí solo se guarda su huella (bcrypt), nunca la contraseña.
--   · Quien la escribe bien abre «Ventas» para SU inicio de sesión. Se cierra
--     sola a los minutos de inactividad configurados (15 por defecto) y, como
--     mucho, a las 12 horas. Otra sesión u otro dispositivo la vuelve a pedir.
--   · Mientras está cerrado, has_section_permission() niega 'ventas' y
--     'contabilidad' a todo el mundo, también al super admin: ni las tablas
--     (RLS) ni las funciones de los dos módulos responden. No es solo la
--     pantalla.
--   · Cinco fallos seguidos en un cuarto de hora dejan a ese usuario esperando.
--   · private.candado_accesos apunta cada apertura, fallo, cierre (a mano o
--     automático), exportación y cambio de contraseña o de minutos. Solo se
--     escribe desde las funciones de este fichero y solo lo lee el super admin.
--   · Sin contraseña puesta, todo sigue como antes.
--
--  No cierra la tabla «clientes»: la comparten Proyectos y Presupuestos.
--
--  Si se olvida la contraseña: update private.candado_ventas set hash = null;
--  (solo desde la base de datos) y se pone una nueva en el panel.
--
--  Vuelta atrás: supabase/rollbacks/20261210300000_candado_ventas_ROLLBACK.sql.
-- ============================================================================

create extension if not exists pgcrypto with schema extensions;

-- ─── 1. Tablas (privadas: nadie las toca desde el panel) ────────────────────
create table if not exists private.candado_ventas (
  id smallint primary key default 1 check (id = 1),
  hash text,
  minutos_inactividad integer not null default 15 check (minutos_inactividad between 2 and 240),
  actualizado_en timestamptz not null default now(),
  actualizado_por uuid
);
insert into private.candado_ventas (id) values (1) on conflict (id) do nothing;

create table if not exists private.candado_desbloqueos (
  sesion_id uuid primary key,
  user_id uuid not null,
  desde timestamptz not null default now(),
  ultima_actividad timestamptz not null default now(),
  tope timestamptz not null
);

create table if not exists private.candado_accesos (
  id bigint generated always as identity primary key,
  en timestamptz not null default clock_timestamp(),
  user_id uuid,
  email text,
  evento text not null check (evento in ('desbloqueo', 'intento_fallido', 'bloqueo_por_intentos', 'bloqueo', 'cierre_automatico',
                                         'exportacion', 'clave_puesta', 'clave_cambiada', 'clave_quitada', 'ajuste')),
  detalle jsonb not null default '{}'::jsonb,
  sesion_id uuid,
  ip text,
  user_agent text
);
create index if not exists candado_accesos_en on private.candado_accesos (en desc);
create index if not exists candado_accesos_usuario on private.candado_accesos (user_id, en desc);

alter table private.candado_ventas enable row level security;
alter table private.candado_desbloqueos enable row level security;
alter table private.candado_accesos enable row level security;
revoke all on private.candado_ventas, private.candado_desbloqueos, private.candado_accesos from public, anon, authenticated;

comment on table private.candado_ventas is 'Candado de «Ventas» (FactuGlass y ContaGlass): huella bcrypt de la contraseña extra y minutos de inactividad. Una fila. Sin huella no hay candado.';
comment on table private.candado_desbloqueos is 'Inicios de sesión que tienen «Ventas» abierto ahora: vale mientras haya actividad reciente y no pase el tope de 12 horas.';
comment on table private.candado_accesos is 'Registro de accesos a «Ventas»: aperturas, fallos, cierres, exportaciones y cambios del candado. Solo lo escriben las funciones candado_*.';

-- ─── 2. Piezas internas ─────────────────────────────────────────────────────
create or replace function private.candado_abierto()
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select case
      when c.hash is null then true
      else exists (
        select 1 from private.candado_desbloqueos d
         where d.sesion_id::text = (select auth.jwt() ->> 'session_id')
           and d.user_id = (select auth.uid())
           and d.tope > clock_timestamp()
           and d.ultima_actividad > clock_timestamp() - make_interval(mins => c.minutos_inactividad))
    end
    from private.candado_ventas c where c.id = 1), true)
$$;

-- Permiso guardado (sin mirar el candado): quien podría entrar en alguno de los dos módulos.
create or replace function private.candado_tiene_permiso()
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce(public.is_super_admin((select auth.uid())), false) or exists (
    select 1 from public.user_permissions p
     where p.user_id = (select auth.uid()) and p.section_key in ('ventas', 'contabilidad') and p.can_view)
$$;

create or replace function private.candado_anotar(p_evento text, p_detalle jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_cab jsonb := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb;
begin
  insert into private.candado_accesos (user_id, email, evento, detalle, sesion_id, ip, user_agent)
  values (auth.uid(),
          coalesce(auth.jwt() ->> 'email', (select u.email from auth.users u where u.id = auth.uid())),
          p_evento, coalesce(p_detalle, '{}'::jsonb),
          nullif(auth.jwt() ->> 'session_id', '')::uuid,
          left(nullif(btrim(split_part(coalesce(v_cab ->> 'x-audit-ip', v_cab ->> 'x-forwarded-for', v_cab ->> 'x-real-ip', ''), ',', 1)), ''), 60),
          left(coalesce(v_cab ->> 'x-audit-user-agent', v_cab ->> 'user-agent'), 300));
end;
$$;

-- Fallos seguidos del usuario en el último cuarto de hora (desde su último acierto) y minutos que le quedan de espera.
create or replace function private.candado_fallos(out fallos integer, out espera integer)
language sql stable security definer set search_path = ''
as $$
  select count(*)::int,
         greatest(1, ceil(extract(epoch from (min(a.en) + interval '15 minutes' - clock_timestamp())) / 60.0))::int
    from private.candado_accesos a
   where a.user_id = auth.uid() and a.evento = 'intento_fallido' and a.en > clock_timestamp() - interval '15 minutes'
     and a.en > coalesce((select max(b.en) from private.candado_accesos b
                           where b.user_id = auth.uid() and b.evento in ('desbloqueo', 'clave_puesta', 'clave_cambiada')), '-infinity')
$$;

create or replace function private.candado_exigir_sesion()
returns void language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or nullif(auth.jwt() ->> 'session_id', '') is null
     or not coalesce((select private.sesion_panel_permitida()), false) then
    raise exception 'candado_sin_sesion: hace falta una sesión del panel' using errcode = '42501';
  end if;
end;
$$;

create or replace function private.candado_abrir_sesion()
returns void language sql security definer set search_path = ''
as $$
  delete from private.candado_desbloqueos where tope < clock_timestamp();
  insert into private.candado_desbloqueos (sesion_id, user_id, desde, ultima_actividad, tope)
  values ((auth.jwt() ->> 'session_id')::uuid, auth.uid(), clock_timestamp(), clock_timestamp(), clock_timestamp() + interval '12 hours')
  on conflict (sesion_id) do update
    set user_id = excluded.user_id, desde = excluded.desde, ultima_actividad = excluded.ultima_actividad, tope = excluded.tope;
$$;

revoke all on function private.candado_abierto(), private.candado_tiene_permiso(), private.candado_anotar(text, jsonb),
  private.candado_fallos(), private.candado_exigir_sesion(), private.candado_abrir_sesion() from public, anon, authenticated;

-- ─── 3. El candado manda sobre los permisos de los dos módulos ──────────────
CREATE OR REPLACE FUNCTION public.has_section_permission(_user_id uuid, _section text, _permission text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    -- Candado de «Ventas» (10/12/2026): sin la contraseña extra en esta sesión, nadie; tampoco el super admin.
    CASE WHEN _section IN ('ventas', 'contabilidad') AND NOT (SELECT private.candado_abierto()) THEN false
    WHEN public.is_super_admin(_user_id) THEN true
    -- Secciones del Super Admin (30/11/2026 y 09/12/2026): nadie más, tenga lo que tenga en user_permissions.
    WHEN _section IN ('trafico_web', 'rrss', 'facturas', 'facturas_subida') THEN false
    ELSE EXISTS (
      SELECT 1 FROM public.user_permissions
      WHERE user_id = _user_id
        AND section_key = _section
        AND (
          (_permission = 'view' AND can_view = true) OR
          (_permission = 'edit' AND can_edit = true)
        )
    )
    END
$function$;

comment on function public.has_section_permission(uuid, text, text) is
  'true si el usuario puede ver/editar la sección. Super admin siempre; trafico_web, rrss, facturas y facturas_subida solo super admin (20261130110000, 20261209210000); ventas y contabilidad, además, solo con el candado de «Ventas» abierto en esta sesión (20261210300000).';

-- ─── 4. Funciones del panel ─────────────────────────────────────────────────
create or replace function public.candado_estado()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'hay_clave', c.hash is not null,
    'abierto', (select private.candado_abierto()),
    'minutos', c.minutos_inactividad,
    'caduca', (select least(d.tope, d.ultima_actividad + make_interval(mins => c.minutos_inactividad))
                 from private.candado_desbloqueos d
                where d.sesion_id::text = auth.jwt() ->> 'session_id' and d.user_id = auth.uid()),
    'puede_configurar', coalesce(public.is_super_admin(auth.uid()), false))
  from private.candado_ventas c where c.id = 1
$$;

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
  if p_clave is null or v_hash is distinct from extensions.crypt(p_clave, v_hash) then
    perform private.candado_anotar('intento_fallido');
    return jsonb_build_object('ok', false, 'motivo', 'clave', 'quedan', 4 - v_fallos);
  end if;
  perform private.candado_abrir_sesion();
  perform private.candado_anotar('desbloqueo');
  return jsonb_build_object('ok', true);
end;
$$;

-- Cierra «Ventas» en esta sesión. p_motivo 'inactividad' lo apunta como cierre automático.
create or replace function public.candado_bloquear(p_motivo text default 'manual')
returns void language plpgsql security definer set search_path = ''
as $$
begin
  delete from private.candado_desbloqueos d
   where d.sesion_id::text = auth.jwt() ->> 'session_id' and d.user_id = auth.uid();
  if found then
    perform private.candado_anotar(case when p_motivo = 'inactividad' then 'cierre_automatico' else 'bloqueo' end);
  end if;
end;
$$;

-- «Sigo aquí»: el panel lo llama mientras se usa. Devuelve si «Ventas» sigue abierto.
create or replace function public.candado_latido()
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if not private.candado_abierto() then
    return false;
  end if;
  update private.candado_desbloqueos d set ultima_actividad = clock_timestamp()
   where d.sesion_id::text = auth.jwt() ->> 'session_id' and d.user_id = auth.uid();
  return true;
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
    if p_actual is null or v_hash is distinct from extensions.crypt(p_actual, v_hash) then
      perform private.candado_anotar('intento_fallido', jsonb_build_object('donde', 'cambio_de_clave'));
      return jsonb_build_object('ok', false, 'motivo', 'clave', 'quedan', 4 - v_fallos);
    end if;
  end if;
  if v_nueva = '' then
    if v_hash is null then
      return jsonb_build_object('ok', true);
    end if;
    update private.candado_ventas set hash = null, actualizado_en = clock_timestamp(), actualizado_por = auth.uid() where id = 1;
    delete from private.candado_desbloqueos;
    perform private.candado_anotar('clave_quitada');
    return jsonb_build_object('ok', true);
  end if;
  if char_length(v_nueva) < 8 then
    raise exception 'candado_clave_corta: la contraseña necesita al menos 8 caracteres' using errcode = '22023';
  end if;
  if octet_length(v_nueva) > 72 then
    raise exception 'candado_clave_larga: la contraseña no puede pasar de 72 caracteres' using errcode = '22023';
  end if;
  insert into private.candado_ventas (id, hash, actualizado_en, actualizado_por)
  values (1, extensions.crypt(v_nueva, extensions.gen_salt('bf', 10)), clock_timestamp(), auth.uid())
  on conflict (id) do update set hash = excluded.hash, actualizado_en = excluded.actualizado_en, actualizado_por = excluded.actualizado_por;
  -- Las demás sesiones abiertas vuelven a pedirla; la de quien la acaba de poner queda abierta.
  delete from private.candado_desbloqueos;
  perform private.candado_abrir_sesion();
  perform private.candado_anotar(case when v_hash is null then 'clave_puesta' else 'clave_cambiada' end);
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.candado_ajustar(p_minutos integer)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform private.candado_exigir_sesion();
  if not coalesce(public.is_super_admin(auth.uid()), false) or not private.candado_abierto() then
    raise exception 'candado_solo_super_admin: el cierre automático lo ajusta el super admin con «Ventas» abierto' using errcode = '42501';
  end if;
  if p_minutos is null or p_minutos not between 2 and 240 then
    raise exception 'candado_minutos: entre 2 y 240 minutos' using errcode = '22023';
  end if;
  update private.candado_ventas set minutos_inactividad = p_minutos, actualizado_en = clock_timestamp(), actualizado_por = auth.uid() where id = 1;
  perform private.candado_anotar('ajuste', jsonb_build_object('minutos', p_minutos));
end;
$$;

-- El panel apunta aquí lo que se saca de «Ventas» (PDF, CSV…): los ficheros se generan en el navegador.
create or replace function public.candado_anotar_exportacion(p_que text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform private.candado_exigir_sesion();
  if not private.candado_tiene_permiso() or not private.candado_abierto() then
    raise exception 'candado_cerrado: «Ventas» está cerrado' using errcode = '42501';
  end if;
  perform private.candado_anotar('exportacion', jsonb_build_object('que', left(coalesce(nullif(btrim(p_que), ''), 'sin detalle'), 200)));
end;
$$;

create or replace function public.candado_accesos(p_limite integer default 100, p_antes bigint default null)
returns table (id bigint, en timestamptz, email text, evento text, detalle jsonb, ip text, user_agent text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.candado_exigir_sesion();
  if not coalesce(public.is_super_admin(auth.uid()), false) or not private.candado_abierto() then
    raise exception 'candado_solo_super_admin: el registro de accesos lo ve el super admin con «Ventas» abierto' using errcode = '42501';
  end if;
  return query
    select a.id, a.en, a.email, a.evento, a.detalle, a.ip, a.user_agent
      from private.candado_accesos a
     where p_antes is null or a.id < p_antes
     order by a.id desc
     limit least(greatest(coalesce(p_limite, 100), 1), 500);
end;
$$;

revoke all on function public.candado_estado(), public.candado_desbloquear(text), public.candado_bloquear(text), public.candado_latido(),
  public.candado_poner_clave(text, text), public.candado_ajustar(integer), public.candado_anotar_exportacion(text),
  public.candado_accesos(integer, bigint) from public, anon;
grant execute on function public.candado_estado(), public.candado_desbloquear(text), public.candado_bloquear(text), public.candado_latido(),
  public.candado_poner_clave(text, text), public.candado_ajustar(integer), public.candado_anotar_exportacion(text),
  public.candado_accesos(integer, bigint) to authenticated;
