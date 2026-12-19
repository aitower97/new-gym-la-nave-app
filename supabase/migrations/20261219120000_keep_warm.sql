-- Mantener el servidor "despierto" (diciembre 2026). Ver docs/PLAN-RENDIMIENTO.md.
--
-- En el servidor gratuito (0,5 GB de RAM) PostgREST cierra sus conexiones a
-- la base tras 7–10 min sin uso y la memoria se va a swap: el siguiente que
-- abre la app espera ~2 s. Cada 2 min, 4 peticiones simultáneas ligeras a la
-- API y 1 a Auth mantienen vivas las conexiones y en memoria lo que usan.
--
-- La clave pública (anon) se toma del cron apply-templates-daily, igual que
-- la usan los demás crons, para no copiarla en el repositorio.
-- Quitar: select cron.unschedule('keep-warm');

SELECT cron.schedule('keep-warm', '*/2 * * * *', $job$
  SELECT net.http_get(
           url := 'https://llkcidbbadjgrrquexqd.supabase.co' ||
                  CASE WHEN g = 5 THEN '/auth/v1/health'
                       ELSE '/rest/v1/app_settings?select=key&limit=1' END,
           headers := jsonb_build_object('apikey', k, 'Authorization', 'Bearer ' || k),
           timeout_milliseconds := 10000)
  FROM (SELECT substring(command FROM 'Bearer ([A-Za-z0-9._-]+)') AS k
          FROM cron.job WHERE jobname = 'apply-templates-daily') s,
       generate_series(1, 5) g
  WHERE s.k IS NOT NULL;
$job$);

-- El historial de ejecuciones crece 720 filas/día con keep-warm: se guarda 7 días.
SELECT cron.schedule('cron-history-cleanup', '30 3 * * *', $job$
  DELETE FROM cron.job_run_details WHERE end_time < now() - interval '7 days';
$job$);
