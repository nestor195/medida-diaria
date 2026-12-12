create table public.tareas (
  id bigint generated always as identity primary key,
  owner_id text not null default auth.uid(),
  texto text not null,
  hecha boolean not null default false,
  created_at timestamptz not null default now()
);

create index tareas_owner_id_idx on public.tareas (owner_id);

alter table public.tareas enable row level security;

create policy "own_select" on public.tareas for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "own_insert" on public.tareas for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy "own_update" on public.tareas for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "own_delete" on public.tareas for delete to authenticated
  using ((select auth.uid()) = owner_id);

grant select, insert, update, delete on public.tareas to authenticated;
