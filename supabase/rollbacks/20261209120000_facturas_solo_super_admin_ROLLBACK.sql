-- Vuelta atrás de 20261209120000_facturas_solo_super_admin.sql: has_section_permission() vuelve a dar
-- 'facturas' y 'facturas_subida' a quien tenga el permiso en user_permissions (los permisos no se borraron).
-- Las secciones de inicio que se quitaron no se recuperan. 'trafico_web' y 'rrss' siguen solo del super admin.
begin;

CREATE OR REPLACE FUNCTION public.has_section_permission(_user_id uuid, _section text, _permission text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    CASE WHEN public.is_super_admin(_user_id) THEN true
    -- Secciones del Super Admin (30/11/2026): nadie más, tenga lo que tenga en user_permissions.
    WHEN _section IN ('trafico_web', 'rrss') THEN false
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
  'true si el usuario puede ver/editar la sección. Super admin siempre; trafico_web y rrss solo super admin (20261130110000).';

commit;
