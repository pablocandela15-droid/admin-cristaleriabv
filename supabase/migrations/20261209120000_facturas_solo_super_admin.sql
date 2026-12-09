-- ============================================================================
-- Facturas, solo para el super admin
-- ----------------------------------------------------------------------------
-- 09/12/2026, petición del dueño: «Quita lo de la info de facturas, el chatbot
-- de facturas y lo del correo y muévelo al superadmin».
-- En el panel, Facturas (Compras, Cargar y Correo y Drive) pasa a
-- /super-admin/facturas y sale del menú del equipo, de Proyectos y de Usuarios;
-- el chat de Proyectos sigue para todos, pero solo busca en las facturas para
-- el super admin (función proyectos-chat). Aquí se cierra en la base de datos:
--
--   · has_section_permission() niega 'facturas' y 'facturas_subida' a quien no
--     es super admin, aunque tenga una fila en user_permissions. Por ella pasan
--     can_read_section/can_edit_section (RLS de las tablas de facturas, del
--     correo y de Drive, RPC y cubo), facturas_puede_subir() y exigirPermiso()
--     de las Edge Functions (procesar-factura, correo-facturas…).
--   · Lo de Proyectos (facturas asignadas, coste y beneficio) va por el permiso
--     'proyectos' y no cambia.
--   · Los permisos guardados NO se borran (la vuelta atrás los devuelve tal
--     cual); solo deja de abrir Facturas al entrar quien la tenía de inicio.
--
-- Se puede aplicar dos veces. Vuelta atrás:
-- supabase/rollbacks/20261209120000_facturas_solo_super_admin_ROLLBACK.sql
-- ============================================================================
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
  'true si el usuario puede ver/editar la sección. Super admin siempre; trafico_web, rrss (20261130110000), facturas y facturas_subida (20261209120000) solo super admin.';

update public.user_roles set seccion_inicio = null where seccion_inicio = 'facturas';

commit;
