-- ============================================================================
--  Diciembre de 2026: los dos documentos sin importe (06/12/2026, pedido por Pablo)
-- ----------------------------------------------------------------------------
--  Tras quitar los listados (20261206130000) quedaban en diciembre dos
--  documentos sin importe, subidos el 02/12/2026 y guardados con esa fecha:
--   · 75: nota de entrega «ABONO GRAPAS», sin fecha ni proveedor ni total.
--   · 1100: «Factura_24_000666_.PDF», que no se pudo leer (sin datos).
--  Pablo pide borrarlos. Solo se tocan si siguen siendo exactamente esos
--  (id, número provisional, archivo y sin total). Copia en `respaldos`
--  (las mismas tablas que la migración anterior) y vuelta atrás en
--  supabase/rollbacks. El PDF original sigue en el almacenamiento.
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
   where total is null and numero_documento = 'SN-DESCONOCIDO-20261202'
     and ((id = 75   and archivo_path = 'originales/2026/12/75-ABONO_GRAPAS.pdf')
       or (id = 1100 and archivo_path = 'originales/2026/12/1100-Factura_24_000666_.PDF'));

  insert into respaldos.facturas_listados_20261206
    select * from public.facturas f
     where f.id = any(v_borrar)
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
end
$$;

do $$
declare t record;
begin
  for t in select schemaname, tablename from pg_tables where schemaname = 'respaldos' loop
    execute format('alter table %I.%I enable row level security', t.schemaname, t.tablename);
    execute format('revoke all on %I.%I from anon, authenticated', t.schemaname, t.tablename);
  end loop;
end
$$;
