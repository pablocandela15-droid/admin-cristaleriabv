-- ============================================================================
-- Tráfico web y RRSS, solo para el super admin
-- ----------------------------------------------------------------------------
-- 30/11/2026, petición del dueño: «Tráfico web y RRSS muévelo a super admin».
-- En el panel pasan a /super-admin/trafico-web y /super-admin/rrss y salen de
-- Usuarios (ya no se pueden dar). Aquí se cierra también en la base de datos:
--
--   · has_section_permission() niega 'trafico_web' y 'rrss' a quien no es
--     super admin, aunque tenga una fila en user_permissions. Por ella pasan
--     can_read_section/can_edit_section (RLS de sus tablas, RPC y cubo rrss) y
--     exigirPermiso() de las Edge Functions, así que todo queda cerrado de una.
--   · Se quitan los permisos guardados de esas dos secciones, de los roles
--     preconfigurados, como sección de inicio y sus interruptores de Control
--     del Panel (ya no son módulos del equipo).
--
-- Se puede aplicar dos veces. Vuelta atrás:
-- supabase/rollbacks/20261130100000_trafico_rrss_solo_super_admin_ROLLBACK.sql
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
  'true si el usuario puede ver/editar la sección. Super admin siempre; trafico_web y rrss solo super admin (20261130100000).';

-- Los permisos de esas secciones ya no sirven: fuera, también de roles, inicio e interruptores.
delete from public.user_permissions where section_key in ('trafico_web', 'rrss');
update public.user_role_presets p
   set permissions = (select coalesce(jsonb_agg(e), '[]'::jsonb)
                        from jsonb_array_elements(p.permissions) e
                       where e->>'section_key' is null or e->>'section_key' not in ('trafico_web', 'rrss'))
 where jsonb_typeof(p.permissions) = 'array'
   and exists (select 1 from jsonb_array_elements(p.permissions) e where e->>'section_key' in ('trafico_web', 'rrss'));
update public.user_roles set seccion_inicio = null where seccion_inicio in ('trafico_web', 'rrss');
delete from public.admin_feature_toggles where section_key in ('trafico_web', 'rrss');

commit;
