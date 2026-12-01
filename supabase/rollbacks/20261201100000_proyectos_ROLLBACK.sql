-- ============================================================================
--  Vuelta atrás de 20261201100000_proyectos.sql (Proyectos, fase 1)
-- ----------------------------------------------------------------------------
--  Quita clientes, proyectos, sus presupuestos, horas y asignaciones de
--  facturas, y las facturas marcadas como stock. Las facturas, proveedores y
--  visitas técnicas NO se tocan (solo pierden el enlace a cliente y proyecto).
--  ¡Borra los clientes y proyectos guardados! Si hay que conservarlos,
--  expórtalos antes.
-- ============================================================================

do $$
begin
  if to_regclass('public.visitas_tecnicas') is not null then
    alter table public.visitas_tecnicas drop constraint if exists visitas_tecnicas_cliente_fk;
    alter table public.visitas_tecnicas drop constraint if exists visitas_tecnicas_proyecto_fk;
  end if;
end;
$$;

drop function if exists public.proyecto_facturas_detalle(uuid);
drop function if exists public.proyectos_buscar_facturas(text, boolean, integer);
drop function if exists public.proyectos_proveedores();

drop table if exists public.facturas_stock;
drop table if exists public.proyecto_facturas;
drop table if exists public.proyecto_horas;
drop table if exists public.proyecto_lineas;
drop table if exists public.proyectos;
drop table if exists public.proyectos_numeracion;
drop table if exists public.clientes;
drop table if exists public.proyectos_config;

drop function if exists public.proyecto_asignar_numero();
drop function if exists public.proyectos_marcar_actualizado();
drop function if exists public.proyectos_config_al_editar();
drop function if exists public.proyectos_descuentos_validos(jsonb);
drop function if exists public.proyectos_mano_obra_valida(jsonb);
drop function if exists public.proyectos_cobro_valido(jsonb);
