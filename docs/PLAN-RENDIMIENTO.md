# Plan de rendimiento — diciembre 2026

Objetivo: que la app abra y cargue rápido para todos (Android e iOS) **sin coste**:
sin plan de pago de Supabase. La app ingresa ~30 €/mes; el presupuesto de
infraestructura es 0 €.

---

## 1. Diagnóstico (19/12/2026)

### Síntomas
- El admin (iOS) y socias de Android (Lourdes Novo, Vanessa) notan la app lenta.
- Sentry, últimos 7 días (mediana / peor 5 %):
  - Abrir la app (`Welcome`): 3,3 s / 8,1 s
  - Menú del socio: 2,5 s / 7,1 s
  - Panel del admin: 4,0 s / 11 s
  - Hace 3 semanas el menú tardaba 1,5 s de mediana.

### Causas encontradas

**A. El servidor se queda sin memoria (causa de fondo).**
Panel de Supabase → Observability → Database:
- RAM ~0,5 GB (servidor gratuito "nano"); lo que tiene en marcha compromete
  1,4 GB → "Memory commitment: SEVERE"; ~400 MB en *swap* (disco).
- CPU casi parada (8 % de media). Picos de espera de disco (IOwait) del 15–40 %:
  es la CPU esperando a traer memoria del disco.

**B. Las conexiones se "duermen" y al volver tardan ~2 s.**
- PostgREST (la API) cierra sus 10 conexiones a la base de datos tras 7–10 min
  sin uso. El siguiente que abre la app espera a que se vuelvan a abrir (una
  detrás de otra, ~1,7 s) y a que la memoria vuelva del disco.
- Medido: las 7 peticiones del arranque tardaron 2,1–2,7 s en el servidor; las
  siguientes, 0,05 s. Con ~100 socios el uso es disperso: casi cada apertura
  lo paga. 20–30 % de las peticiones tardan >1,5 s en el servidor.

**C. La app pide demasiadas cosas a la vez al abrir.**
Cuantas más peticiones simultáneas, más conexiones hay que despertar:
- Arranque 1.25: sesión, rol, versión mínima (`app_versions`, 2,8 s de
  mediana), contenido de portada (`app_content`, 2,2 s), token push (se
  re-registra en cada apertura, 2,6 s), mudanzas de la lista de espera
  (`waitlist_moves`, en cada vuelta a primer plano, 1,1 s), menú, cupo…
- Panel del admin: 5 peticiones grandes (`adminStats.ts`: todos los perfiles,
  planes, plantillas y pagos) → 11 s en el peor 5 %.

**D. Android estuvo 4 semanas en la versión vieja.**
- La 1.25.0 se quedó en borrador en Play Console (`eas.json` → `submit` →
  `releaseStatus: "draft"`). 51 usuarios de Android siguieron en la 1.23.0
  (10–12 peticiones al abrir el menú). Publicada a mano el 19/12.

### Lo que NO es la causa
| Qué | Uso | Límite gratis |
|---|---|---|
| Base de datos | 42 MB | 500 MB |
| Transferencia | 0,12 GB/mes | 5 GB |
| Archivos | 3 MB | 1 GB |
| Usuarios activos | 27 | 50.000 |
| Lecturas desde memoria (caché) | 100 % | — |
- Ningún aviso de salud de Supabase; limpieza automática al día.
- El aviso "Grace period is over" es genérico (política de uso justo desde el
  30/10); no hay ningún límite superado.
- Los móviles: Lourdes usa un Xiaomi Poco X3 Pro (gama media, bien).

### Riesgo a futuro: crecimiento de datos
- `workout_logs` crece ~150 filas/semana (~8.000/año). Hoy son 2.000.
- Historial (`WorkoutHistoryScreen`, `fetchAllRows`) y Progreso
  (`WorkoutProgressScreen`) descargan **todos** los registros del socio cada
  vez. Hoy no se nota; con un año de datos, sí.

---

## 2. Plan de acción

### Fase 1 — Servidor despierto (hoy, sin versión nueva, 0 €)

**1.1 Tarea "mantener caliente". RETIRADA el 20/12 — no volver a ponerla.**

> **Qué pasó:** activada el 19/12 a las 19:32. Cada ejecución (cada 2 min)
> obligaba al servidor a cerrar y copiar un tramo de su registro interno, aunque
> no hubiera cambios: pasó de escribir 50–100 MB/hora a ~490 MB/hora. Tras 12 h
> se agotó el saldo de uso de disco del plan gratuito, Supabase frenó el disco
> y el 20/12 de 9:08 a ~10:20 (hora de España) la app no cargaba (peticiones de
> más de un minuto o error). Se reinició el proyecto y se quitó el job
> (`20261220100000_remove_keep_warm.sql`). Ningún dato se perdió.
> **Lección:** en el plan gratuito nada debe tocar la base de datos de forma
> periódica y frecuente; cada ejecución de `pg_cron` escribe aunque no haga nada.

Diseño original, como referencia:
- `pg_cron` cada 2 min → `pg_net` lanza 4 peticiones ligeras y simultáneas a la
  API (`/rest/v1/app_settings?select=key&limit=1`, la clave pública ya está en
  los crons) y 1 a Auth (`/auth/v1/health`).
- Mantiene vivas las conexiones de PostgREST (se cierran a los 7–10 min) y en
  memoria lo que usa cada petición, para que no se vaya al disco.
- Coste: ~3.600 peticiones/día, insignificante frente a los límites
  (transferencia ~1 MB/día).
- Migración: `supabase/migrations/2026122xxxxxxx_keep_warm.sql` (job
  `keep-warm`). Se quita con `select cron.unschedule('keep-warm')`.
- **Cómo se mide** (antes / 48 h después):
  - % de peticiones REST con >1,5 s en el servidor (`edge_logs`,
    `response.origin_time`). Hoy: 20–30 %. Objetivo: <5 %.
  - Sentry: `Welcome` y `MainMenu`, mediana y peor 5 %.
  - Panel Supabase: swap y IOwait.

**1.2 Android sin borradores.**
- `eas.json` → `submit.production.android.releaseStatus`: `"draft"` →
  `"completed"`, para que cada versión salga igual que en iOS.
- Alternativa si se prefiere revisar a mano: dejar `draft` y añadir el paso
  "Play Console → Enviar a revisión" al checklist de publicación (CLAUDE.md).

### Fase 2 — App más ligera (versión 1.26)

**2.1 Arranque en una sola petición.**
- RPC `app_start()` (una llamada tras tener sesión) que devuelva: rol, versión
  mínima/última, contenido de portada (`app_content`), ajustes
  (`app_settings`), mudanzas pendientes de la lista de espera y, para socios,
  lo que hoy da `member_menu` y el cupo.
- La app lo guarda en memoria y en el móvil (ya existe `screenCache`) y pinta
  al instante con lo guardado mientras llega lo nuevo.
- Ficheros: `postLogin.ts`, `appVersion.ts`, `appContent.ts`,
  `bookingSettings.ts`, `waitlistMoves.ts`, `MainMenuScreen.tsx`,
  `planEnforcement.ts`.
- Objetivo: de ~8 peticiones simultáneas al abrir a 1–2.

**2.2 Token push solo cuando cambia.**
- Guardar en el móvil el último token registrado; hacer el `upsert` solo si
  cambia o han pasado 7 días (`pushNotifications.ts`).

**2.3 Mudanzas de lista de espera sin repetir.**
- Al volver a primer plano, comprobar `waitlist_moves` solo si han pasado
  >60 s desde la última vez (`WaitlistMoveModal.tsx`). Hoy: 1.270 llamadas/semana.

**2.4 Panel del admin en una petición.**
- RPC `admin_dashboard_stats()` que calcule en la base de datos lo que hoy hace
  `adminStats.ts` con 5 descargas grandes. Objetivo: de 4 s a <1 s.

**2.5 Historial y Progreso que no crezcan con los datos.**
- Historial: cargar por páginas (últimas 4 semanas y "cargar más").
- Progreso: RPC que devuelva ya calculado por ejercicio (mejor marca, última
  fecha, serie para la gráfica) en vez de todos los registros.

**2.6 Alarma.**
- Alerta en Sentry si la mediana de `Welcome` o `MainMenu` pasa de 2 s en una
  hora, para enterarnos antes que el admin.

Cada punto se valida en el emulador (E2E con fly97) y midiendo antes/después en
Sentry, como el resto de cambios.

### Fase 3 — Solo si con las fases 1 y 2 no basta: salir del servidor gratuito pequeño

Criterio para activarla: tras 2 semanas con fases 1 y 2, más del 10 % de las
aperturas por encima de 3 s, o el swap sigue disparado.

Opciones sin coste o casi (a evaluar entonces, con prueba de restauración):
| Opción | Coste | Memoria | Contras |
|---|---|---|---|
| Supabase autoalojado en Oracle Cloud "Always Free" (ARM) | 0 € | hasta 24 GB | Mantenimiento, copias y actualizaciones a nuestro cargo; Oracle puede reclamar instancias inactivas |
| Supabase autoalojado en Hetzner (CAX11) | ~4–5 €/mes | 4 GB | Igual que arriba, pero más fiable |
| Seguir en Supabase gratis | 0 € | 0,5 GB | Lo actual |

La migración usaría el volcado cifrado y el procedimiento de `docs/RESTORE.md`.
No se toca hasta tener datos de las fases 1 y 2.

---

## 3. Orden y seguimiento

| # | Qué | Cuándo | Estado |
|---|---|---|---|
| 1.1 | Tarea mantener caliente + medición | — | Retirada 20/12: agotó el saldo de disco y dejó la app caída ~1 h (ver 1.1). Referencia previa: 21,5 % de peticiones >1,5 s, p95 4,75 s |
| 1.2 | Android sin borradores | Ya | Hecho 19/12 (`releaseStatus: completed`) |
| 2.1 | Arranque en una petición (`app_start`) | 1.26 | Hecho 19/12: primera tanda de ~10–12 peticiones a 4 |
| 2.2 | Token push solo si cambia (o cada 7 días), 5 s después de abrir | 1.26 | Hecho 19/12 |
| 2.3 | Lista de espera: como mucho una comprobación por minuto al volver a la app | 1.26 | Hecho 19/12 |
| 2.4 | Panel del admin en una petición (`admin_dashboard`) | 1.26 | Hecho 19/12 (cifras comprobadas contra el cálculo anterior) |
| 2.5 | Historial y Progreso por páginas | — | Aplazado: el socio con más registros tiene 92 en 3,5 meses (~300/año). Revisar cuando alguien pase de 2.000 |
| 2.6 | Alerta en Sentry (mediana Welcome+MainMenu > 2 s en 1 h) | Ya | Hecho 19/12 (monitor 2927771, avisa por la alerta de producción) |
| 3 | Migración | Solo si hace falta | En espera |
