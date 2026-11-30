-- Vuelta atrás de 20261130100000_trafico_rrss_solo_super_admin.sql: has_section_permission() vuelve a dar
-- 'trafico_web' y 'rrss' a quien tenga el permiso en user_permissions (como antes). Los permisos, roles, secciones
-- de inicio e interruptores que quitó la migración no se recuperan: hay que volver a darlos desde Usuarios.
begin;

CREATE OR REPLACE FUNCTION public.has_section_permission(_user_id uuid, _section text, _permission text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    CASE WHEN public.is_super_admin(_user_id) THEN true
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

comment on function public.has_section_permission(uuid, text, text) is null;

commit;
