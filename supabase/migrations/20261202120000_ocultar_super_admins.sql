-- Los super admins solo los ven otros super admins (dueño, 02/12/2026).
--
-- Antes: quien tenía «Ver» en la sección Usuarios (can_read_section('usuarios'))
-- leía todas las filas de user_roles, user_permissions y super_admins, también
-- las de los super admins (y en super_admins, su email).
-- Ahora: esas tres políticas dejan fuera a los super admins. Un super admin lo
-- sigue viendo todo con sus propias políticas («Super admins pueden consultar
-- roles/permisos», «Super admins pueden ver todos los super admins») y cada uno
-- sigue viendo su propia fila. La lista de la Edge Function list-users hace lo
-- mismo. Editar y borrar usuarios ya era solo de super admins (RLS y Edge
-- Functions admin-*), así que un usuario normal tampoco puede tocarlos.
begin;

drop policy if exists user_roles_select_seccion_usuarios on public.user_roles;
create policy user_roles_select_seccion_usuarios
  on public.user_roles for select to authenticated
  using ((select public.can_read_section('usuarios')) and not public.is_super_admin(user_id));

drop policy if exists user_permissions_select_seccion_usuarios on public.user_permissions;
create policy user_permissions_select_seccion_usuarios
  on public.user_permissions for select to authenticated
  using ((select public.can_read_section('usuarios')) and not public.is_super_admin(user_id));

-- En super_admins todas las filas son de super admins: quien no lo es no lee ninguna.
drop policy if exists super_admins_select_seccion_usuarios on public.super_admins;

commit;
