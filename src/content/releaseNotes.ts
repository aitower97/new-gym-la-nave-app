/**
 * releaseNotes.ts — Lo que sale en "Novedades" tras una actualización.
 *
 * La más reciente, ARRIBA. Cada entrada se enseña una vez por móvil (se
 * recuerda su id). El socio ve `member`; el admin ve `admin` y después
 * `member`. Quien se dio de alta después de `date` no la ve: para él no es
 * nuevo.
 *
 * Frases cortas, una idea por línea, sin explicar el cómo.
 */

export interface ReleaseNote {
  /** Único y estable; se guarda como "vista" en el móvil */
  id: string;
  /** "YYYY-MM-DD" */
  date: string;
  member: string[];
  admin: string[];
}

export const RELEASE_NOTES: ReleaseNote[] = [
  {
    id: '2026-12-arranque',
    date: '2026-12-19',
    member: [
      'La app abre aún más rápido',
    ],
    admin: [
      'El panel de inicio carga al momento',
    ],
  },
  {
    id: '2026-12-enlaces',
    date: '2026-11-29',
    member: [
      'La app abre y carga más rápido',
      'Los enlaces de los avisos ya se pueden abrir',
    ],
    admin: [
      'Clases lejanas: ves quién irá por plantilla',
      'Estrella en otra hora de su día: espera la primera ahí',
    ],
  },
  {
    id: '2026-11-rapida',
    date: '2026-11-22',
    member: [
      'App más rápida, sobre todo en Android',
    ],
    admin: [
      'Contador de clases usadas de cada socio, corregido',
      'Plantilla con clase llena: a la lista de espera, con prioridad si quieres',
      'Lista de espera: añade, quita y ordena desde la clase',
    ],
  },
  {
    id: '2026-10-lista-espera-cierre',
    date: '2026-10-14',
    member: [
      'La lista de espera te sube hasta pocos minutos antes de la clase',
    ],
    admin: [
      'Lista de espera: tú eliges hasta cuándo entra gente',
    ],
  },
  {
    id: '2026-10-clases-socio',
    date: '2026-10-11',
    member: [
      'Al añadir un ejercicio, te sugiere los del entrenador',
      'Fotos de perfil nítidas al ampliarlas',
    ],
    admin: [
      'Clases de cada socio: qué días y a qué hora viene',
      'Ejercicios: tú decides qué nombres repetidos se unen',
      'Socios con el alta sin completar, marcados',
    ],
  },
  {
    id: '2026-10-renombrar-ejercicio',
    date: '2026-10-06',
    member: [
      'Pantallas más rápidas y fluidas',
      'Renombra un ejercicio en Mi progreso, sin perder su historial',
    ],
    admin: [
      'Renombra ejercicios en el entreno de cada socio',
    ],
  },
  {
    id: '2026-10-asistencia',
    date: '2026-10-01',
    member: [
      'Más fluida al cambiar de pantalla',
    ],
    admin: [
      'Asistencia: marca ✗ a quien no vino en la clase',
      'Le llega un aviso para que cancele la próxima vez',
    ],
  },
  {
    id: '2026-10-01',
    date: '2026-10-01',
    member: [
      'Entra con Google o Apple',
      'Hasta 2 clases el mismo día',
      'Lista de espera: varias a la vez, y mantener o volver a tu hora',
      'RPE con medios (7,5) y rangos (7/8)',
    ],
    admin: [
      'Bajas y cambios de clase, en cada clase',
      'Fecha de nacimiento en la ficha del socio',
      'Textos e imágenes de la app, editables',
      'Máximo de clases por día, en ajustes de reserva',
      'Las plantillas se aplican cada noche',
      'Plantillas con fechas: una semana, o un cambio desde un día',
      'A final de mes, eliges si el pago es de este mes o del siguiente',
    ],
  },
];
