-- Medida Diaria deja de ser la demo de tareas y pasa a guardar mediciones de
-- salud (presion arterial, glucosa y peso). Cada fila pertenece a un usuario y
-- solo ese usuario puede leerla, editarla o borrarla.
drop table if exists public.tareas;

-- Catalogo de tipos de medicion: lo leen todos los usuarios, nadie lo escribe
-- desde la app.
create table public.tipos_medicion (
  id text primary key,
  nombre text not null,
  descripcion text,
  unidad text not null,
  requiere_dos_valores boolean not null default false,
  permite_pulso boolean not null default false,
  orden integer not null default 1,
  activo boolean not null default true
);

insert into public.tipos_medicion (id, nombre, descripcion, unidad, requiere_dos_valores, permite_pulso, orden) values
  ('presion', 'Presion arterial', 'Sistolica y diastolica', 'mmHg', true, true, 1),
  ('glucosa', 'Glucosa', 'Glucosa en sangre', 'mg/dL', false, false, 2),
  ('peso', 'Peso', 'Peso corporal', 'kg', false, false, 3);

alter table public.tipos_medicion enable row level security;

create policy "tipos_select" on public.tipos_medicion for select to authenticated
  using (true);

grant select on public.tipos_medicion to authenticated;

-- Mediciones del usuario.
create table public.mediciones (
  id bigint generated always as identity primary key,
  owner_id text not null default auth.uid(),
  tipo_id text not null references public.tipos_medicion (id),
  valor numeric not null,
  valor2 numeric,
  pulso integer,
  unidad text not null,
  fecha_hora timestamptz not null,
  observacion text,
  created_at timestamptz not null default now()
);

create index mediciones_owner_fecha_idx on public.mediciones (owner_id, fecha_hora desc);

alter table public.mediciones enable row level security;

create policy "own_select" on public.mediciones for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "own_insert" on public.mediciones for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy "own_update" on public.mediciones for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "own_delete" on public.mediciones for delete to authenticated
  using ((select auth.uid()) = owner_id);

grant select, insert, update, delete on public.mediciones to authenticated;
