-- Suscripciones de notificaciones push del navegador (Web Push).
-- Una fila por navegador suscripto. Cada usuario ve y maneja solo las suyas.
create table public.push_subscriptions (
  id bigint generated always as identity primary key,
  owner_id text not null default auth.uid(),
  endpoint text not null unique,
  p256dh_key text not null,
  auth_key text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  last_test_at timestamptz
);

create index push_subscriptions_owner_idx on public.push_subscriptions (owner_id);

alter table public.push_subscriptions enable row level security;

create policy "own_select" on public.push_subscriptions for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "own_insert" on public.push_subscriptions for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy "own_update" on public.push_subscriptions for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "own_delete" on public.push_subscriptions for delete to authenticated
  using ((select auth.uid()) = owner_id);

grant select, insert, update, delete on public.push_subscriptions to authenticated;
