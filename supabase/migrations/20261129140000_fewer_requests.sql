-- Menos viajes por pantalla (noviembre 2026).
--
-- El servidor (plan nano) se atasca a ratos unos segundos y retiene todas las
-- peticiones en vuelo: cuantas menos lance cada pantalla, menos se nota.
--   · day_schedule devuelve también las colas del socio (antes, una petición
--     aparte a my_waitlist_entries en cada cambio de día).
--   · member_menu: lo que el menú del socio pedía en 6 peticiones, en una.
-- Compatibles con las versiones instaladas: day_schedule solo añade una clave.

-- ── Reservas: el día + mis colas ──────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.day_schedule(p_date date)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  v_ids uuid[];
  v_classes jsonb;
BEGIN
  SELECT coalesce(array_agg(c.id ORDER BY c.class_time), '{}'),
         coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.class_time), '[]')
    INTO v_ids, v_classes
  FROM classes c
  WHERE c.class_date = p_date;

  RETURN jsonb_build_object(
    'classes', v_classes,
    'roster', coalesce((
      SELECT jsonb_agg(jsonb_build_object('class_id', r.class_id, 'user_id', r.user_id, 'username', r.username, 'avatar_url', r.avatar_url))
      FROM class_roster r WHERE r.class_id = ANY(v_ids)), '[]'),
    'waitlist', coalesce((
      SELECT jsonb_agg(to_jsonb(w))
      FROM class_waitlist_public(v_ids) w), '[]'),
    -- Todas las colas del socio (no solo las de este día): la pantalla las
    -- usa para saber en qué puesto está en cada clase
    'my_waitlist', coalesce((
      SELECT jsonb_agg(jsonb_build_object('class_id', m.class_id, 'posicion', m.posicion, 'total', m.total))
      FROM public.my_waitlist_entries() m), '[]')
  );
END $$;

-- ── Menú del socio: todo de una vez ───────────────────────────────────────
-- Con la sesión del socio (RLS normal): solo ve lo suyo.
CREATE OR REPLACE FUNCTION public.member_menu(
  p_today date, p_week_start date, p_week_end date, p_streak_from date)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT jsonb_build_object(
    'profile', (SELECT jsonb_build_object(
        'avatar_url', p.avatar_url, 'username', p.username, 'full_name', p.full_name,
        'has_seen_tutorial', p.has_seen_tutorial, 'created_at', p.created_at)
      FROM profiles p WHERE p.id = (SELECT auth.uid())),
    'total_bookings', (SELECT count(*) FROM bookings b WHERE b.user_id = (SELECT auth.uid())),
    'week_bookings', (SELECT count(*) FROM bookings b JOIN classes c ON c.id = b.class_id
        WHERE b.user_id = (SELECT auth.uid()) AND c.class_date BETWEEN p_week_start AND p_week_end),
    'unread', (SELECT count(*) FROM notifications n WHERE n.user_id = (SELECT auth.uid()) AND NOT n.read),
    -- Días con reserva desde p_streak_from, para calcular la racha en la app
    'booking_dates', coalesce((SELECT jsonb_agg(DISTINCT c.class_date) FROM bookings b JOIN classes c ON c.id = b.class_id
        WHERE b.user_id = (SELECT auth.uid()) AND c.class_date >= p_streak_from), '[]'),
    'today_logged', coalesce((SELECT jsonb_agg(DISTINCT l.exercise_id) FROM workout_logs l
        WHERE l.user_id = (SELECT auth.uid()) AND l.date = p_today), '[]')
  );
$$;
REVOKE ALL ON FUNCTION public.member_menu(date, date, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.member_menu(date, date, date, date) TO authenticated;
