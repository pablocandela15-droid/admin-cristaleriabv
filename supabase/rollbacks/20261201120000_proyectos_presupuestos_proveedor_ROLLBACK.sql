-- Vuelta atrás de 20261201120000_proyectos_presupuestos_proveedor.sql
drop function if exists public.proyectos_crear_proveedor(text);
drop table if exists public.proyecto_presupuestos_proveedor;
drop function if exists public.proyectos_lineas_proveedor_validas(jsonb);
