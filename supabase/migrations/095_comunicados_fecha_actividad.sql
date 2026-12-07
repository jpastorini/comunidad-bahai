-- 095 · Comunicados que se ocultan solos al pasar la actividad
--
-- Pedido el 2026-12-07: un comunicado que anuncia una actividad (una
-- Fiesta, una charla, una convocatoria) deja de tener sentido en la
-- lista el día después. `activity_date` es el día de la actividad (el
-- último, si dura varios); desde el día siguiente —día civil de
-- Montevideo— la app del creyente lo saca de la lista y del Inicio.
-- NULL = un comunicado general, que no vence nunca.
--
-- No se borra nada ni cambia la RLS: el comunicado sigue existiendo, se
-- abre por su link (los avisos ya enviados) y se lista en "Comunicados
-- pasados". Vale igual para los de la AEL y los de la AEN.

alter table public.messages
  add column if not exists activity_date date;

comment on column public.messages.activity_date is
  'Día de la actividad que anuncia el comunicado (el último si dura varios). Desde el día siguiente se oculta de la lista del creyente. NULL = no vence.';
