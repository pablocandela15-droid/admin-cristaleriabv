-- ============================================================================
--  Vuelta atrás de 20261206173000_borrar_sin_importe_diciembre.sql
-- ----------------------------------------------------------------------------
--  Devuelve los documentos 75 y 1100 con sus líneas y enlaces (OCR y correo)
--  desde las copias del esquema `respaldos`.
-- ============================================================================
insert into public.facturas
  select * from respaldos.facturas_listados_20261206 r
   where r.id in (75, 1100) and not exists (select 1 from public.facturas f where f.id = r.id);
insert into public.productos_factura
  select * from respaldos.productos_factura_listados_20261206 r
   where r.factura_id in (75, 1100) and not exists (select 1 from public.productos_factura p where p.id = r.id);
update public.ocr_trabajos o set factura_id = e.factura_id
  from respaldos.enlaces_listados_20261206 e
 where e.tabla = 'ocr_trabajos' and e.factura_id in (75, 1100) and o.id::text = e.id;
update public.correo_adjuntos c set factura_id = e.factura_id
  from respaldos.enlaces_listados_20261206 e
 where e.tabla = 'correo_adjuntos' and e.factura_id in (75, 1100) and c.id::text = e.id;
