/** Racha semanal del menú del socio (lógica pura, para Jest). */

// Fecha local (no toISOString(), que cerca de medianoche en España cae en el
// día UTC anterior o siguiente y desincroniza los cálculos con calendario real).
export const toLocalDateStr = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Lunes (00:00 local) de la semana ISO que contiene la fecha dada. */
export function mondayOfWeek(d: Date): Date {
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const day = monday.getDay(); // 0 = domingo
  monday.setDate(monday.getDate() - (day === 0 ? 6 : day - 1));
  return monday;
}

/**
 * Racha de semanas ISO consecutivas (contando la actual) en las que el
 * usuario tiene al menos una reserva — pasada o futura dentro de esa semana,
 * igual de "cuenta" que "Esta semana" ya trata las reservas próximas de esta
 * semana como actividad de esta semana. Se corta en la primera semana sin
 * ninguna reserva. Mira como mucho 26 semanas atrás para no traer todo el
 * historial de reservas de socios muy antiguos.
 */
export function weeklyStreakFromDates(bookingDates: string[], today: Date): number {
  const weeksWithBooking = new Set(
    bookingDates.map((d) => toLocalDateStr(mondayOfWeek(new Date(d + 'T00:00:00'))))
  );
  if (weeksWithBooking.size === 0) return 0;

  let streak = 0;
  const cursor = mondayOfWeek(today);
  while (weeksWithBooking.has(toLocalDateStr(cursor))) {
    streak++;
    cursor.setDate(cursor.getDate() - 7);
  }
  return streak;
}
