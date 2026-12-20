-- Quitar la tarea "mantener caliente" (20 diciembre 2026). Ver docs/PLAN-RENDIMIENTO.md, 1.1.
-- Cada ejecución cada 2 min hacía escribir al servidor ~490 MB/hora de registro
-- interno; tras 12 h agotó el saldo de disco del plan gratuito y la app estuvo
-- caída ~1 h. Ya ejecutado en producción a mano. No volver a programarla.
-- (cron-history-cleanup se queda: es diaria y no molesta.)
SELECT cron.unschedule('keep-warm')
 WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'keep-warm');
