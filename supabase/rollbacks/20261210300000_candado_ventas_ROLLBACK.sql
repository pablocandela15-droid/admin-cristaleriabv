-- Vuelta atrás de 20261210300000_candado_ventas.sql: FactuGlass y ContaGlass vuelven a abrirse solo con el permiso
-- de cada usuario (sin contraseña extra). Se pierden la contraseña guardada y el registro de accesos a «Ventas».
-- pgcrypto se queda instalada (ya estaba antes).
begin;

CREATE OR REPLACE FUNCTION public.has_section_permission(_user_id uuid, _section text, _permission text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    CASE WHEN public.is_super_admin(_user_id) THEN true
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
  'true si el usuario puede ver/editar la sección. Super admin siempre; trafico_web, rrss, facturas y facturas_subida solo super admin (20261130110000, 20261209210000).';

drop function if exists public.candado_estado();
drop function if exists public.candado_desbloquear(text);
drop function if exists public.candado_bloquear(text);
drop function if exists public.candado_latido();
drop function if exists public.candado_poner_clave(text, text);
drop function if exists public.candado_ajustar(integer);
drop function if exists public.candado_anotar_exportacion(text);
drop function if exists public.candado_accesos(integer, bigint);
drop function if exists private.candado_abierto();
drop function if exists private.candado_tiene_permiso();
drop function if exists private.candado_anotar(text, jsonb);
drop function if exists private.candado_fallos();
drop function if exists private.candado_exigir_sesion();
drop function if exists private.candado_abrir_sesion();
drop table if exists private.candado_desbloqueos;
drop table if exists private.candado_accesos;
drop table if exists private.candado_ventas;

commit;
