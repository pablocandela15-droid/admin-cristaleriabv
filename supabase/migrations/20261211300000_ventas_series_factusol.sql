-- ============================================================================
-- FactuGlass: quitar del panel series importadas de Factusol — 11/12/2026
-- ----------------------------------------------------------------------------
-- Antes: lo importado de Factusol no se podía borrar de ninguna manera, y la importación traía siempre todas las
--   series (en Factusol hay, al menos, la 1 y la 9).
-- Ahora: un super admin puede quitar del panel las series de Factusol que elija (FactuGlass › Ajustes › «Series de
--   Factusol»). Se borran sus presupuestos, albaranes y facturas importados, con sus líneas, cobros y rastro, y la
--   serie queda apuntada en ventas_series_excluidas: la importación no la vuelve a traer hasta que se readmita.
--   · No toca clientes, artículos, formas de pago ni ContaGlass (decisión del dueño, 11/12/2026: lo importado de
--     ContaSOL se queda como está), ni los documentos hechos en el panel.
--   · No quita (y dice cuántos) los documentos de los que cuelga algo que se queda: uno del que salió otro documento
--     que no se borra, uno rectificado desde el panel, uno enlazado a un proyecto o uno traspasado a ContaGlass
--     (la factura o alguno de sus cobros tiene asiento).
--   · Va por tandas (p_limite) para no pasarse de tiempo; el panel la llama hasta que no queda nada.
--   · Como la importación, no deja una fila de auditoría por documento (sería guardar una copia de lo que se quiere
--     quitar): deja una por tanda, con las series y cuántos documentos se han borrado.
--   · No tiene vuelta atrás dentro del panel: para recuperarlos hay que readmitir la serie y volver a importar.
-- Vuelta atrás: supabase/rollbacks/20261211300000_ventas_series_factusol_ROLLBACK.sql
-- ============================================================================

-- ─── 1. Series que la importación no trae ───────────────────────────────────
create table if not exists public.ventas_series_excluidas (
  serie        text primary key check (serie = upper(btrim(serie)) and char_length(serie) between 1 and 10),
  quitada_en   timestamptz not null default now(),
  quitada_por  uuid default auth.uid()
);
comment on table public.ventas_series_excluidas is
  'Series de Factusol quitadas del panel: la importación de FactuGlass no las vuelve a traer. Solo se escribe con '
  'ventas_quitar_series_factusol y ventas_readmitir_series_factusol (super admin).';
alter table public.ventas_series_excluidas enable row level security;
revoke all on table public.ventas_series_excluidas from public, anon, authenticated;
grant all on table public.ventas_series_excluidas to service_role;
grant select on table public.ventas_series_excluidas to authenticated;
drop policy if exists "acceso_panel_no_bloqueado" on public.ventas_series_excluidas;
create policy "acceso_panel_no_bloqueado" on public.ventas_series_excluidas as restrictive for all to authenticated
  using ((select private.sesion_panel_permitida())) with check ((select private.sesion_panel_permitida()));
drop policy if exists ventas_series_excluidas_lectura on public.ventas_series_excluidas;
create policy ventas_series_excluidas_lectura on public.ventas_series_excluidas for select to authenticated
  using ((select public.can_read_section('ventas')));
-- No se audita fila a fila: quitar y readmitir ya dejan su apunte en la auditoría.
drop trigger if exists trg_auditoria on public.ventas_series_excluidas;

-- ─── 2. Qué documentos importados no se pueden quitar ───────────────────────
-- Los de esas series de los que cuelga algo que se queda. Interna: la usan las dos funciones de abajo.
create or replace function public.ventas_series_bloqueados(p_series text[])
returns setof uuid language plpgsql stable security definer set search_path = public
as $$
begin
  return query
    select d.id from public.ventas_documentos d
     where d.origen = 'factusol' and d.serie = any(p_series)
       and (d.proyecto_id is not null
         -- rectificado por un documento que no se borra
         or exists (select 1 from public.ventas_documentos r where r.rectifica_id = d.id and not (r.origen = 'factusol' and r.serie = any(p_series)))
         -- en el rastro de un documento que no se borra
         or exists (select 1 from public.ventas_relaciones x join public.ventas_documentos o on o.id = x.destino_id
                     where x.origen_id = d.id and not (o.origen = 'factusol' and o.serie = any(p_series)))
         or exists (select 1 from public.ventas_relaciones x join public.ventas_documentos o on o.id = x.origen_id
                     where x.destino_id = d.id and not (o.origen = 'factusol' and o.serie = any(p_series))));
  -- Con ContaGlass instalado: los traspasados (tienen asiento la factura o alguno de sus cobros).
  if to_regclass('public.conta_asientos') is not null then
    return query execute
      'select d.id from public.ventas_documentos d
        where d.origen = ''factusol'' and d.serie = any($1)
          and (exists (select 1 from public.conta_asientos a where a.ventas_documento_id = d.id)
            or exists (select 1 from public.conta_asientos a join public.ventas_cobros c on c.id = a.ventas_cobro_id where c.documento_id = d.id))'
      using p_series;
  end if;
end;
$$;

-- ─── 3. Lo que hay de cada serie ────────────────────────────────────────────
create or replace function public.ventas_series_factusol()
returns jsonb language sql stable security definer set search_path = public
as $$
  select case when not coalesce(public.can_read_section('ventas') and (select private.sesion_panel_permitida()), false) then '{}'::jsonb else jsonb_build_object(
    'series', coalesce((select jsonb_agg(to_jsonb(s) order by s.serie) from (
        select d.serie, count(*) filter (where d.tipo = 'presupuesto')::int as presupuestos, count(*) filter (where d.tipo = 'albaran')::int as albaranes,
               count(*) filter (where d.tipo = 'factura')::int as facturas,
               coalesce(sum((select count(*) from public.ventas_lineas l where l.documento_id = d.id)), 0)::int as lineas,
               coalesce(sum((select count(*) from public.ventas_cobros c where c.documento_id = d.id)), 0)::int as cobros
          from public.ventas_documentos d where d.origen = 'factusol' group by d.serie) s), '[]'::jsonb),
    'excluidas', coalesce((select jsonb_agg(e.serie order by e.serie) from public.ventas_series_excluidas e), '[]'::jsonb),
    'puede_quitar', coalesce(public.can_edit_section('ventas') and public.is_super_admin(auth.uid()), false)
  ) end
$$;

-- ─── 4. Lo que se va a borrar (para enseñarlo antes de confirmar) ───────────
create or replace function public.ventas_series_previsto(p_series text[])
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  v_series text[] := array(select distinct upper(btrim(s)) from unnest(coalesce(p_series, '{}'::text[])) s where btrim(coalesce(s, '')) <> '' order by 1);
  v_bloqueados uuid[];
  v jsonb;
begin
  if not coalesce(public.can_read_section('ventas') and (select private.sesion_panel_permitida()), false) then
    return '{}'::jsonb;
  end if;
  v_bloqueados := array(select distinct b from public.ventas_series_bloqueados(v_series) b);
  select jsonb_build_object(
      'documentos', count(*)::int, 'presupuestos', (count(*) filter (where d.tipo = 'presupuesto'))::int,
      'albaranes', (count(*) filter (where d.tipo = 'albaran'))::int, 'facturas', (count(*) filter (where d.tipo = 'factura'))::int,
      'lineas', coalesce(sum((select count(*) from public.ventas_lineas l where l.documento_id = d.id)), 0)::int,
      'cobros', coalesce(sum((select count(*) from public.ventas_cobros c where c.documento_id = d.id)), 0)::int)
    into v
    from public.ventas_documentos d
   where d.origen = 'factusol' and d.serie = any(v_series) and d.id <> all(v_bloqueados);
  return v || jsonb_build_object('series', to_jsonb(v_series), 'bloqueados', cardinality(v_bloqueados));
end;
$$;

-- ─── 5. Quitar series ───────────────────────────────────────────────────────
-- Devuelve {borrados, quedan, bloqueados}. Hay que llamarla hasta que «quedan» sea 0.
create or replace function public.ventas_quitar_series_factusol(p_series text[], p_limite integer default 300)
returns jsonb language plpgsql security definer set search_path = public set statement_timeout = '45s'
as $$
declare
  v_series text[];
  v_bloqueados uuid[];
  v_lim integer := greatest(1, least(coalesce(p_limite, 300), 2000));
  v_n integer := 0;
  v_quedan integer;
begin
  perform public.ventas_exigir_edicion();
  if not coalesce(public.is_super_admin(auth.uid()), false) then
    raise exception 'ventas_sin_permiso: solo un super admin puede quitar series importadas' using errcode = '42501';
  end if;
  v_series := array(select distinct upper(btrim(s)) from unnest(coalesce(p_series, '{}'::text[])) s where btrim(coalesce(s, '')) <> '' order by 1);
  if cardinality(v_series) = 0 then
    raise exception 'ventas_series_vacias: indica qué series quitar' using errcode = 'P0001';
  end if;

  -- Lo primero, que la importación deje de traerlas (aunque el borrado se quede a medias).
  insert into public.ventas_series_excluidas (serie) select s from unnest(v_series) s on conflict (serie) do nothing;

  v_bloqueados := array(select distinct b from public.ventas_series_bloqueados(v_series) b);

  perform set_config('ventas.importando', '1', true);
  with objetivo as (
    select d.id from public.ventas_documentos d
     where d.origen = 'factusol' and d.serie = any(v_series) and d.id <> all(v_bloqueados)
     order by d.ejercicio, d.id
     limit v_lim
  )
  delete from public.ventas_documentos d using objetivo o where d.id = o.id;
  get diagnostics v_n = row_count;
  perform set_config('ventas.importando', '', true);

  select count(*) into v_quedan from public.ventas_documentos d
   where d.origen = 'factusol' and d.serie = any(v_series) and d.id <> all(v_bloqueados);
  if v_n > 0 then
    insert into public.audit_log (actor_user_id, accion, tabla, registro_id, detalles)
    values (auth.uid(), 'eliminar', 'ventas_documentos', 'series-factusol',
            jsonb_build_object('operacion', 'quitar-series-factusol', 'series', to_jsonb(v_series), 'documentos_borrados', v_n,
                               'quedan_por_borrar', v_quedan, 'no_se_quitan', cardinality(v_bloqueados)));
  end if;
  return jsonb_build_object('borrados', v_n, 'quedan', v_quedan, 'bloqueados', cardinality(v_bloqueados));
end;
$$;

-- Volver a admitir una serie en la importación (no trae nada por sí sola: hay que importar otra vez).
create or replace function public.ventas_readmitir_series_factusol(p_series text[])
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v_series text[] := array(select distinct upper(btrim(s)) from unnest(coalesce(p_series, '{}'::text[])) s where btrim(coalesce(s, '')) <> '');
  v_n integer;
begin
  perform public.ventas_exigir_edicion();
  if not coalesce(public.is_super_admin(auth.uid()), false) then
    raise exception 'ventas_sin_permiso: solo un super admin puede readmitir series' using errcode = '42501';
  end if;
  delete from public.ventas_series_excluidas where serie = any(v_series);
  get diagnostics v_n = row_count;
  if v_n > 0 then
    insert into public.audit_log (actor_user_id, accion, tabla, registro_id, detalles)
    values (auth.uid(), 'actualizar', 'ventas_documentos', 'series-factusol',
            jsonb_build_object('operacion', 'readmitir-series-factusol', 'series', to_jsonb(v_series)));
  end if;
  return jsonb_build_object('readmitidas', v_n);
end;
$$;

-- ─── 6. Permisos ────────────────────────────────────────────────────────────
revoke all on function public.ventas_series_bloqueados(text[]) from public, anon, authenticated;
grant execute on function public.ventas_series_bloqueados(text[]) to service_role;
do $$
declare
  f text;
begin
  foreach f in array array['public.ventas_series_factusol()', 'public.ventas_series_previsto(text[])',
                           'public.ventas_quitar_series_factusol(text[], integer)',
                           'public.ventas_readmitir_series_factusol(text[])'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end;
$$;

notify pgrst, 'reload schema';
