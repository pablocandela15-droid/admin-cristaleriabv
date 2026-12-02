-- Inventario de Drive.
drop table if exists public.drive_inventario;
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'drive_importaciones' and column_name = 'modo') then
    delete from public.drive_importaciones where modo = 'inventario';
  end if;
end;
$$;
alter table public.drive_importaciones drop constraint if exists drive_importaciones_modo_check;
alter table public.drive_importaciones drop column if exists modo;
-- Vuelta atrás de 20261202100000_correo_descartado.sql: los «descartado» pasan a «error» y vuelve el check anterior.
update public.correo_adjuntos set estado = 'error' where estado = 'descartado';
alter table public.correo_adjuntos drop constraint if exists correo_adjuntos_estado_check;
alter table public.correo_adjuntos add constraint correo_adjuntos_estado_check
  check (estado in ('leyendo', 'guardado', 'repetido', 'error'));
