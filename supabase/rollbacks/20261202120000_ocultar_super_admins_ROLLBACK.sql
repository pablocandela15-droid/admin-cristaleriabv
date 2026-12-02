-- Vuelta atrás de 20261202120000_ocultar_super_admins.sql: quien tiene «Ver» en
-- Usuarios vuelve a leer las filas de los super admins en user_roles,
-- user_permissions y super_admins (como antes).
begin;

drop policy if exists user_roles_select_seccion_usuarios on public.user_roles;
create policy user_roles_select_seccion_usuarios
  on public.user_roles for select to authenticated
  using ((select public.can_read_section('usuarios')));

drop policy if exists user_permissions_select_seccion_usuarios on public.user_permissions;
create policy user_permissions_select_seccion_usuarios
  on public.user_permissions for select to authenticated
  using ((select public.can_read_section('usuarios')));

drop policy if exists super_admins_select_seccion_usuarios on public.super_admins;
create policy super_admins_select_seccion_usuarios
  on public.super_admins for select to authenticated
  using ((select public.can_read_section('usuarios')));

commit;
