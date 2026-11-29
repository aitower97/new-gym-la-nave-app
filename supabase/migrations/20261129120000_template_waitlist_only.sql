-- Espera con prioridad en otra clase del mismo día (noviembre 2026).
--
-- Caso real: una socia tiene plantilla a las 11:00, pero prefiere las 10:00,
-- que casi siempre está llena. El admin marca en su plantilla las 10:00 solo
-- con estrella: esa fila no reserva nunca (ni cuenta para el cupo); cuando la
-- clase está llena, smart-action la mete la primera en la cola
-- (template_join_waitlist con prioridad). Si se libera plaza, entra y se suelta
-- su plaza de las 11:00 (fill_waitlist_vacancy); la app le pregunta después si
-- se queda o vuelve.

ALTER TABLE public.booking_templates
  ADD COLUMN IF NOT EXISTS waitlist_only boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.booking_templates.waitlist_only IS
  'Solo lista de espera con prioridad: no reserva ni cuenta para el cupo; smart-action la apunta a la cola si la clase está llena.';
