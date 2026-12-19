-- Arranque y panel del admin en una petición (diciembre 2026, versión 1.26).
-- Ver docs/PLAN-RENDIMIENTO.md (fase 2): cada petición simultánea al abrir la
-- app tiene que despertar una conexión del servidor gratuito; cuantas menos,
-- menos se espera.

-- ── Arranque: rol, versión mínima, contenido de portada y ajustes ─────────
-- Con la sesión de quien llama (RLS normal). Sin sesión (portada) devuelve lo
-- público: versión, contenido y el ajuste latest_app_version.
CREATE OR REPLACE FUNCTION public.app_start(p_platform text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT jsonb_build_object(
    'role', (SELECT r.role FROM user_roles r WHERE r.user_id = (SELECT auth.uid())),
    'version', (SELECT jsonb_build_object('minimum_version', v.minimum_version,
                                          'latest_version', v.latest_version, 'store_url', v.store_url)
                  FROM app_versions v WHERE v.platform = p_platform LIMIT 1),
    'content', coalesce((SELECT jsonb_agg(jsonb_build_object('key', c.key, 'value', c.value)) FROM app_content c), '[]'),
    'settings', coalesce((SELECT jsonb_object_agg(s.key, s.value) FROM app_settings s), '{}')
  );
$$;
REVOKE ALL ON FUNCTION public.app_start(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_start(text) TO anon, authenticated;

-- ── Panel del admin: lo que calculaba adminStats.ts con 7 descargas ───────
-- Mismas reglas: socios = perfiles que no son admin; impago = plan recurrente
-- (mensual/trimestral/anual) sin pago del periodo actual pasado el margen
-- (offset_days de la plantilla payment_blocked, 5 por defecto; el margen
-- vence el día N del periodo, como isGraceExpired en planPayments.ts).
-- p_today y p_now_time: fecha y hora locales del móvil del admin (España).
CREATE OR REPLACE FUNCTION public.admin_dashboard(p_today date, p_now_time time)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  v_grace int;
  v_starts jsonb;
BEGIN
  IF NOT public.is_admin() THEN RETURN NULL; END IF;

  SELECT coalesce((SELECT offset_days FROM notification_templates WHERE key = 'payment_blocked' LIMIT 1), 5)
    INTO v_grace;
  v_starts := jsonb_build_object(
    'monthly',   date_trunc('month',   p_today)::date,
    'quarterly', date_trunc('quarter', p_today)::date,
    'yearly',    date_trunc('year',    p_today)::date);

  RETURN (
    WITH today AS (
      SELECT c.id, c.name, c.class_time, c.max_spots,
             (SELECT count(*) FROM bookings b WHERE b.class_id = c.id) AS booked
        FROM classes c WHERE c.class_date = p_today
    ), members AS (
      SELECT p.id, p.plan_id, p.template_not_required, mp.billing_period
        FROM profiles p LEFT JOIN membership_plans mp ON mp.id = p.plan_id
       WHERE p.role IS DISTINCT FROM 'admin'
    )
    SELECT jsonb_build_object(
      'classesToday', (SELECT count(*) FROM today),
      'totalBookings', (SELECT coalesce(sum(booked), 0) FROM today),
      'occupancyRate', (SELECT CASE WHEN sum(max_spots) > 0
                               THEN round(100.0 * sum(booked) / sum(max_spots)) ELSE 0 END FROM today),
      'totalUsers', (SELECT count(*) FROM profiles),
      'membersWithoutPlan', (SELECT count(*) FROM members WHERE plan_id IS NULL),
      'membersWithoutTemplate', (SELECT count(*) FROM members m
          WHERE m.plan_id IS NOT NULL AND NOT coalesce(m.template_not_required, false)
            AND NOT EXISTS (SELECT 1 FROM booking_templates t WHERE t.user_id = m.id AND t.is_active)),
      'membersWithPendingPayment', (SELECT count(*) FROM members m
          WHERE m.billing_period IN ('monthly', 'quarterly', 'yearly')
            AND p_today >= (v_starts->>m.billing_period)::date + (v_grace - 1)
            AND NOT EXISTS (SELECT 1 FROM plan_payments pp
                             WHERE pp.user_id = m.id AND pp.period_start = (v_starts->>m.billing_period)::date)),
      'upcoming', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name, 'class_time', class_time,
                                                                 'max_spots', max_spots, 'booked', booked) ORDER BY class_time)
                              FROM (SELECT * FROM today WHERE class_time >= p_now_time ORDER BY class_time LIMIT 3) u), '[]')
    ));
END $$;
REVOKE ALL ON FUNCTION public.admin_dashboard(date, time) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_dashboard(date, time) TO authenticated;
