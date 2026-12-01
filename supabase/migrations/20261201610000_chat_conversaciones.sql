-- Chat de Proyectos: historial de conversaciones guardado por usuario.
-- Cada conversación es una fila con sus mensajes (jsonb: rol, texto, fuentes). Cada usuario ve, continúa y
-- borra solo las suyas, y solo si puede ver Proyectos o Facturas (como el propio chat).
-- No se audita: cada mensaje reescribe la fila y llenaría la auditoría de copias de la conversación.

-- ─── 1. Fuera de la auditoría (antes de crear la tabla, para que el disparador de eventos no la instale) ──
do $$
declare
  v_def text;
begin
  for v_def in
    select pg_get_functiondef(p.oid) from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname in ('instalar_auditoria_panel', 'fn_audit_nueva_tabla')
  loop
    if position('''chat_conversaciones''' in v_def) = 0 and position('''rrss_metricas_capturas'')' in v_def) > 0 then
      execute replace(v_def, '''rrss_metricas_capturas'')', '''rrss_metricas_capturas'',''chat_conversaciones'')');
    end if;
  end loop;
end;
$$;

-- ─── 2. Tabla ───────────────────────────────────────────────────────────────
create table if not exists public.chat_conversaciones (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid(),
  titulo         text not null default 'Conversación' check (char_length(titulo) between 1 and 120),
  mensajes       jsonb not null default '[]'::jsonb check (jsonb_typeof(mensajes) = 'array' and pg_column_size(mensajes) < 2000000),
  creado_en      timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
comment on table public.chat_conversaciones is 'Historial del chat de Proyectos: conversaciones de cada usuario (mensajes en jsonb).';
create index if not exists chat_conversaciones_usuario_idx on public.chat_conversaciones (user_id, actualizado_en desc);

create or replace function public.chat_conversaciones_tocar()
returns trigger language plpgsql set search_path = public as $$
begin
  new.actualizado_en := now();
  new.user_id := old.user_id; -- una conversación no cambia de dueño
  new.creado_en := old.creado_en;
  return new;
end;
$$;
drop trigger if exists chat_conversaciones_tocar on public.chat_conversaciones;
create trigger chat_conversaciones_tocar before update on public.chat_conversaciones
  for each row execute function public.chat_conversaciones_tocar();
drop trigger if exists trg_auditoria on public.chat_conversaciones;

-- ─── 3. Permisos ────────────────────────────────────────────────────────────
alter table public.chat_conversaciones enable row level security;
revoke all on table public.chat_conversaciones from public, anon, authenticated;
grant all on table public.chat_conversaciones to service_role;
grant select, insert, update, delete on table public.chat_conversaciones to authenticated;

drop policy if exists "acceso_panel_no_bloqueado" on public.chat_conversaciones;
create policy "acceso_panel_no_bloqueado" on public.chat_conversaciones as restrictive for all to authenticated
  using ((select private.sesion_panel_permitida())) with check ((select private.sesion_panel_permitida()));
drop policy if exists chat_conversaciones_propias on public.chat_conversaciones;
create policy chat_conversaciones_propias on public.chat_conversaciones for all to authenticated
  using (user_id = (select auth.uid()) and ((select public.can_read_section('proyectos')) or (select public.can_read_section('facturas'))))
  with check (user_id = (select auth.uid()) and ((select public.can_read_section('proyectos')) or (select public.can_read_section('facturas'))));
