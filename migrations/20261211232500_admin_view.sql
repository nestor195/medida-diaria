-- Vista de administracion para la demo: lee TODAS las filas, de todos los usuarios.
-- Corre con los privilegios del dueno de la base (security_invoker = off), por eso
-- saltea la politica por fila de public.tareas. Solo se le da SELECT a usuarios
-- con sesion iniciada.
create view public.tareas_todas
  with (security_invoker = off) as
  select
    t.id,
    t.texto,
    t.hecha,
    t.created_at,
    t.owner_id,
    u.email as owner_email
  from public.tareas t
  left join auth."user" u on u.id = t.owner_id;

grant select on public.tareas_todas to authenticated;
