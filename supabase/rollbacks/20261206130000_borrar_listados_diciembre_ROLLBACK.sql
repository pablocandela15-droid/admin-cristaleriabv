-- ============================================================================
--  Vuelta atrás de 20261206130000_borrar_listados_diciembre.sql
-- ----------------------------------------------------------------------------
--  Devuelve los documentos 177, 204 y 972 con sus líneas y sus enlaces (OCR y
--  correo), y la fecha anterior del resumen de Cerviglas (208), desde las
--  copias del esquema `respaldos`.
-- ============================================================================
insert into public.facturas
  select * from respaldos.facturas_listados_20261206 r
   where r.id <> 208 and not exists (select 1 from public.facturas f where f.id = r.id);
insert into public.productos_factura
  select * from respaldos.productos_factura_listados_20261206 r
   where not exists (select 1 from public.productos_factura p where p.id = r.id);
update public.ocr_trabajos o set factura_id = e.factura_id
  from respaldos.enlaces_listados_20261206 e where e.tabla = 'ocr_trabajos' and o.id::text = e.id;
update public.correo_adjuntos c set factura_id = e.factura_id
  from respaldos.enlaces_listados_20261206 e where e.tabla = 'correo_adjuntos' and c.id::text = e.id;
update public.facturas f set fecha = r.fecha, observaciones = r.observaciones
  from respaldos.facturas_listados_20261206 r where r.id = 208 and f.id = 208;
