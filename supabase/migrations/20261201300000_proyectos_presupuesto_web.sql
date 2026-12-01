-- ============================================================================
--  Proyectos: de qué solicitud de la web sale cada proyecto
-- ----------------------------------------------------------------------------
--  Web › Presupuestos enseña las solicitudes que mandan los clientes desde la
--  calculadora de la web, y cada una se puede «Pasar a proyecto» (crea el
--  cliente, si no estaba, y el proyecto con los datos de la solicitud).
--  proyectos.presupuesto_id guarda la solicitud de origen: una solicitud solo
--  se pasa una vez (unique) y, si se borra, el proyecto se queda sin ella.
--  Las políticas de proyectos (sección «proyectos») ya cubren la columna.
--
--  Vuelta atrás: supabase/rollbacks/20261201300000_proyectos_presupuesto_web_ROLLBACK.sql.
-- ============================================================================

alter table public.proyectos add column if not exists presupuesto_id uuid
  references public.presupuestos(id) on delete set null;
create unique index if not exists proyectos_presupuesto_id_key on public.proyectos (presupuesto_id)
  where presupuesto_id is not null;
comment on column public.proyectos.presupuesto_id is
  'Solicitud de presupuesto de la web (presupuestos.id) de la que sale el proyecto («Pasar a proyecto» en Web › Presupuestos). '
  'Una solicitud, como mucho un proyecto.';
