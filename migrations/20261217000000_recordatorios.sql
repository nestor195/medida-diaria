-- Recordatorio diario por usuario: si está prendido y a qué hora.
-- Una fila por usuario. Sin fila, el recordatorio está prendido a las 21:00,
-- que es como venía funcionando la función de push. `ultimo_envio` es la fecha
-- local del último aviso: la función la usa para no mandar dos veces el mismo
-- día cuando corre cada cuarto de hora.
create table public.recordatorios (
  owner_id text primary key default auth.uid(),
  activo boolean not null default true,
  hora time not null default '21:00',
  ultimo_envio date,
  actualizado_en timestamptz not null default now()
);

alter table public.recordatorios enable row level security;

create policy "own_select" on public.recordatorios for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "own_insert" on public.recordatorios for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy "own_update" on public.recordatorios for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);

grant select, insert, update on public.recordatorios to authenticated;
