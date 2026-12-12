-- ═════════════════════════════════════════════════════════════════
-- 096 · Fotos sin evento ("sueltas") y la fecha del momento
--
-- Pedido el 2026-12-12: hay actividades que la Asamblea no cargó en el
-- calendario y la gente no tenía dónde subir sus fotos. Ahora una foto
-- puede no tener evento (`event_type = 'libre'`, `event_id` nulo), con una
-- nota y la fecha en que se sacó.
--
-- * `taken_on` es la fecha del MOMENTO, no la de subida: la pantalla
--   Fotos de la comunidad (/fotos) ordena por ella. En una foto suelta la
--   elige quien la sube (arranca con la del archivo); en una de evento es
--   la fecha del evento. Las filas viejas se rellenan acá.
-- * Quién la ve no cambia: la policy de lectura de la 047 deja afuera de
--   los Amigos de la Fe solo `event_type = 'feast'`, así que una suelta la
--   ve toda la comunidad. La comunidad la pone el servidor (la de quien sube).
--
-- Run once in the Supabase SQL Editor.
-- ═════════════════════════════════════════════════════════════════

alter table public.event_photos
  drop constraint if exists event_photos_event_type_check;
alter table public.event_photos
  add constraint event_photos_event_type_check
  check (event_type in ('calendar', 'feast', 'libre'));

alter table public.event_photos
  alter column event_id drop not null;

alter table public.event_photos
  drop constraint if exists event_photos_event_ref_check;
alter table public.event_photos
  add constraint event_photos_event_ref_check
  check ((event_type = 'libre') = (event_id is null));

-- ─── La fecha del momento ────────────────────────────────────────
alter table public.event_photos
  add column if not exists taken_on date;

-- Eventos del calendario: su fecha.
update public.event_photos ep
set taken_on = make_date(ce.year, ce.month, ce.day)
from public.calendar_events ce
where ep.event_type = 'calendar'
  and ep.event_id = ce.id
  and ep.taken_on is null;

-- Fiestas: el día del primer lugar cargado o, sin lugares, la víspera
-- (la misma regla que feastCelebration() en lib/feast-schedule.ts).
update public.event_photos ep
set taken_on = coalesce(
  (select (min(fl.starts_at) at time zone 'America/Montevideo')::date
     from public.feast_locations fl where fl.feast_id = f.id),
  f.gregorian_date - 1
)
from public.feasts f
where ep.event_type = 'feast'
  and ep.event_id = f.id
  and ep.taken_on is null;

-- Lo que quede (evento borrado, fecha faltante): el día en que se subió.
update public.event_photos
set taken_on = (created_at at time zone 'America/Montevideo')::date
where taken_on is null;

alter table public.event_photos
  alter column taken_on set default ((now() at time zone 'America/Montevideo')::date);
alter table public.event_photos
  alter column taken_on set not null;

create index if not exists event_photos_locality_taken_idx
  on public.event_photos (locality_id, taken_on desc, created_at desc);

-- ─── Las notificaciones de reacciones y comentarios ──────────────
-- Copian event_type de la foto; sin esto, reaccionar a una foto suelta
-- fallaría en el trigger.
alter table public.social_notifications
  drop constraint if exists social_notifications_event_type_check;
alter table public.social_notifications
  add constraint social_notifications_event_type_check
  check (event_type in ('calendar', 'feast', 'libre'));
