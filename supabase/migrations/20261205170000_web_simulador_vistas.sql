-- ============================================================================
--  Web › Simulador: fotos de catálogo en los colores que faltan («vistas»)
-- ----------------------------------------------------------------------------
--  En el paso «Acabado» de la web, al elegir un color la foto de la mampara
--  cambia a ese color. El catálogo solo trae foto de algunos colores de cada
--  modelo; para los demás, la Edge Function `web-simulador` (accion «vista»)
--  genera UNA VEZ la misma foto de catálogo con el metal en ese acabado, la
--  guarda en el cubo público `simulador-vistas` y la apunta aquí. El catálogo
--  que lee la web incluye las vistas hechas (estado ok) de cada modelo.
--
--  Se lanzan desde el servidor (pg_net, cabecera x-ocr-secret de Vault):
--    select public.web_simulador_vistas_lanzar(4);   -- 4 en paralelo
--  Cada llamada coge el siguiente color que falte. El gasto va a ia_uso
--  (función «web-simulador», disparador «vistas»).
--
--  Vuelta atrás: supabase/rollbacks/20261205170000_web_simulador_vistas_ROLLBACK.sql.
-- ============================================================================

create table if not exists public.web_simulador_vistas (
  -- Id del modelo tal como lo ve la web: «<catalogo_id>:<modelo_id>».
  modelo_id      text not null check (char_length(modelo_id) between 3 and 250),
  color          text not null check (color ~ '^[a-z]{2,20}$'),
  -- Foto del catálogo (chat_fotos_conocimiento.id) de la que sale.
  foto_origen    text not null check (char_length(foto_origen) between 1 and 130),
  estado         text not null default 'generando' check (estado in ('generando', 'ok', 'error')),
  -- Ruta dentro del cubo simulador-vistas (con estado ok).
  ruta           text check (ruta is null or ruta ~ '^[a-z0-9][a-z0-9-]{0,120}/[a-z0-9][a-z0-9-]{0,160}\.jpg$'),
  ancho          integer,
  alto           integer,
  error          text check (error is null or char_length(error) <= 500),
  actualizado_en timestamptz not null default now(),
  primary key (modelo_id, color)
);
comment on table public.web_simulador_vistas is
  'Fotos de catálogo del simulador de la web en los colores que el catálogo no trae (generadas una vez con IA por '
  'web-simulador, accion «vista»). La web las enseña en el paso «Acabado» al elegir ese color. Borrar una fila hace que '
  'se vuelva a generar en la siguiente tanda.';

-- Cubo público: las fotos se enseñan en la web sin sesión.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('simulador-vistas', 'simulador-vistas', true, 5242880, array['image/jpeg'])
    on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit,
                                   allowed_mime_types = excluded.allowed_mime_types;
  end if;
end;
$$;

-- Coge (modelo, color) para generarlo. false si ya está hecho o otro lo está haciendo (menos de 10 minutos).
create or replace function public.web_simulador_vista_reclamar(p_modelo text, p_color text, p_origen text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare v_n integer;
begin
  insert into public.web_simulador_vistas as v (modelo_id, color, foto_origen)
  values (p_modelo, p_color, p_origen)
  on conflict (modelo_id, color) do update
    set foto_origen = excluded.foto_origen, estado = 'generando', error = null, actualizado_en = now()
    where v.estado = 'error' or (v.estado = 'generando' and v.actualizado_en < now() - interval '10 minutes');
  get diagnostics v_n = row_count;
  return v_n > 0;
end;
$$;

create or replace function public.web_simulador_vista_guardar(
  p_modelo text, p_color text, p_ruta text, p_ancho integer, p_alto integer, p_error text
) returns void language sql security definer set search_path = ''
as $$
  update public.web_simulador_vistas
     set estado = case when p_ruta is null then 'error' else 'ok' end,
         ruta = p_ruta, ancho = p_ancho, alto = p_alto, error = left(p_error, 500), actualizado_en = now()
   where modelo_id = p_modelo and color = p_color;
$$;

-- Lanza n generaciones (cada una coge el siguiente color que falte). Devuelve cuántas llamadas hizo o 'sin_vault'.
create or replace function public.web_simulador_vistas_lanzar(p_n integer default 1)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  v_url text;
  v_secreto text;
  v_n integer := least(greatest(coalesce(p_n, 1), 1), 8);
begin
  if to_regclass('vault.decrypted_secrets') is null then
    return 'sin_vault';
  end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = ''project_url'' limit 1' into v_url;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = ''ocr_trabajos_secret'' limit 1' into v_secreto;
  if coalesce(v_url, '') = '' or coalesce(v_secreto, '') = '' then
    return 'sin_vault';
  end if;
  for i in 1 .. v_n loop
    execute 'select net.http_post(url := $1, headers := $2, body := $3, timeout_milliseconds := 170000)'
      using rtrim(v_url, '/') || '/functions/v1/web-simulador',
            jsonb_build_object('Content-Type', 'application/json', 'x-ocr-secret', v_secreto),
            jsonb_build_object('accion', 'vista', 'turno', i);
  end loop;
  return v_n::text;
end;
$$;
comment on function public.web_simulador_vistas_lanzar(integer) is
  'Lanza hasta 8 generaciones de vistas por color del simulador (web-simulador, accion «vista», x-ocr-secret de Vault). '
  'Cada una coge el siguiente color que falte. Sin project_url u ocr_trabajos_secret en Vault devuelve sin_vault.';

-- Las vistas son un gasto único del negocio, no de los clientes: no cuentan para el tope de gasto al mes del simulador.
create or replace function public.web_simulador_gasto_mes()
returns numeric language plpgsql stable security definer set search_path = ''
as $$
declare
  v numeric := 0;
begin
  if to_regclass('public.ia_uso') is not null then
    execute 'select coalesce(sum(coste_usd), 0) from public.ia_uso where funcion = $1 and created_at >= $2 '
            'and coalesce(disparador, '''') <> ''vistas'''
      into v using 'web-simulador', public.web_simulador_inicio('month');
  end if;
  return coalesce(v, 0);
end;
$$;

-- ─── Permisos ───────────────────────────────────────────────────────────────
alter table public.web_simulador_vistas enable row level security;
revoke all on table public.web_simulador_vistas from public, anon, authenticated;
grant all on table public.web_simulador_vistas to service_role;
drop policy if exists "acceso_panel_no_bloqueado" on public.web_simulador_vistas;
create policy "acceso_panel_no_bloqueado" on public.web_simulador_vistas as restrictive for all to authenticated
  using ((select private.sesion_panel_permitida())) with check ((select private.sesion_panel_permitida()));
drop policy if exists web_simulador_vistas_lectura on public.web_simulador_vistas;
create policy web_simulador_vistas_lectura on public.web_simulador_vistas for select to authenticated
  using ((select public.can_read_section('web_contenido')));
drop policy if exists web_simulador_vistas_borrar on public.web_simulador_vistas;
create policy web_simulador_vistas_borrar on public.web_simulador_vistas for delete to authenticated
  using ((select public.can_edit_section('web_contenido')));
grant select, delete on table public.web_simulador_vistas to authenticated;

revoke all on function public.web_simulador_vista_reclamar(text, text, text) from public, anon, authenticated;
revoke all on function public.web_simulador_vista_guardar(text, text, text, integer, integer, text) from public, anon, authenticated;
revoke all on function public.web_simulador_vistas_lanzar(integer) from public, anon, authenticated;
grant execute on function public.web_simulador_vista_reclamar(text, text, text) to service_role;
grant execute on function public.web_simulador_vista_guardar(text, text, text, integer, integer, text) to service_role;

-- Datos derivados: sin trigger de auditoría.
drop trigger if exists trg_auditoria on public.web_simulador_vistas;
