-- ============================================================================
--  Facturas de «diciembre» que no eran de diciembre (06/12/2026, pedido por Pablo)
-- ----------------------------------------------------------------------------
--  Tres documentos subidos el 02/12/2026 sin fecha propia se guardaron con la
--  del día de subida y salían como gasto de diciembre:
--   · 177 y 204: listados de Hierros Játiva (59 facturas de 2024 y 7 de 2022)
--     que repiten facturas ya cargadas una a una → se borran.
--   · 972: F. Sola 251575, duplicado exacto de la 82 → se borra.
--   · 208: resumen de 22 facturas de Cerviglas de 2021 que no están cargadas
--     de otra forma → se queda, fechado el 31/12/2021.
--  Solo toca esas filas si siguen siendo exactamente esas (id, número e
--  importe), así que en la demo o en una base vacía no hace nada. Antes guarda
--  una copia en el esquema `respaldos` (vuelta atrás en supabase/rollbacks).
--  El PDF original de cada uno sigue en el almacenamiento.
-- ============================================================================
create schema if not exists respaldos;
revoke all on schema respaldos from public;

create table if not exists respaldos.facturas_listados_20261206 as
  select * from public.facturas where false;
create table if not exists respaldos.productos_factura_listados_20261206 as
  select * from public.productos_factura where false;
create table if not exists respaldos.enlaces_listados_20261206 (tabla text, id text, factura_id bigint);

do $$
declare
  v_borrar bigint[];
begin
  select coalesce(array_agg(id), '{}') into v_borrar
    from public.facturas
   where (id = 177 and numero_documento = 'SN-HIERROS-20261202'   and total = 44594.23)
      or (id = 204 and numero_documento = 'SN-HIERROS-20261202-2' and total = 1538.08)
      or (id = 972 and numero_documento = '251575' and total = 32297.51
          and exists (select 1 from public.facturas d where d.id = 82 and d.numero_documento = '251575' and d.total = 32297.51));

  -- Copia (las dos filas de Cerviglas también: su fecha anterior).
  insert into respaldos.facturas_listados_20261206
    select * from public.facturas f
     where (f.id = any(v_borrar) or (f.id = 208 and f.numero_documento = 'SN-CERVIGLAS-20261202' and f.fecha = '2026-12-02'))
       and not exists (select 1 from respaldos.facturas_listados_20261206 r where r.id = f.id);
  insert into respaldos.productos_factura_listados_20261206
    select * from public.productos_factura p
     where p.factura_id = any(v_borrar)
       and not exists (select 1 from respaldos.productos_factura_listados_20261206 r where r.id = p.id);
  insert into respaldos.enlaces_listados_20261206
    select 'ocr_trabajos', id::text, factura_id from public.ocr_trabajos where factura_id = any(v_borrar)
    union all
    select 'correo_adjuntos', id::text, factura_id from public.correo_adjuntos where factura_id = any(v_borrar);

  delete from public.facturas where id = any(v_borrar);

  update public.facturas
     set fecha = '2021-12-31',
         observaciones = coalesce(observaciones, '') ||
           ' [06/12/2026] Resumen de 21 facturas y 1 abono de Cerviglas de 2021 (F-210040 a F-213802): sin fecha propia, se fecha el 31/12/2021 para que cuente en su año y no en diciembre de 2026.'
   where id = 208 and numero_documento = 'SN-CERVIGLAS-20261202' and fecha = '2026-12-02';
end
$$;

-- Las copias no se leen desde la app: RLS activado y sin políticas (solo service_role).
do $$
declare t record;
begin
  for t in select schemaname, tablename from pg_tables where schemaname = 'respaldos' loop
    execute format('alter table %I.%I enable row level security', t.schemaname, t.tablename);
    execute format('revoke all on %I.%I from anon, authenticated', t.schemaname, t.tablename);
  end loop;
end
$$;
