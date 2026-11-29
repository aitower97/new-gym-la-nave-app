/**
 * Socios de plantilla previstos en clases lejanas (solo admin).
 *
 * Las plantillas valen para siempre, pero las reservas reales se crean poco a
 * poco: 60 días al guardar la plantilla y 14 cada noche (smart-action). Más
 * allá de esos 14 días, el admin ve aquí quién irá por plantilla aunque aún no
 * tenga reserva. No escribe nada: es solo para enseñar.
 */
import { supabase } from '../lib/supabase';
import { effectivePeriod, periodKey, TemplatePeriod } from './templatePeriods';

/** Mismo horizonte que smart-action: hasta ahí, lo que cuenta son las reservas reales. */
export const TEMPLATE_NIGHTLY_HORIZON_DAYS = 14;

export interface ProjectionClass {
  id: string;
  class_date: string;
  class_time: string;
  class_type: string;
}

export interface ProjectionTemplate {
  user_id: string;
  day_of_week: number;
  class_time: string;
  class_type: string;
  valid_from: string | null;
  valid_until: string | null;
  /** Solo espera: no reserva, no se prevé */
  waitlist_only?: boolean;
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Hoy (fecha local del móvil, que está en España) + 14 días, "YYYY-MM-DD":
 * las clases de después se proyectan. Sin toLocaleString con timeZone: en
 * Android (Hermes) puede no estar y daba una fecha inválida, sin previstos.
 */
export function projectionStartAfter(now = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + TEMPLATE_NIGHTLY_HORIZON_DAYS);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Por clase, los socios que la plantilla reservaría: el mismo cruce que
 * smart-action (día, hora y tipo, y la plantilla que manda ese día), quitando
 * a quien ya tiene reserva o se borró de esa clase (`excluded`: "user|class").
 */
export function projectTemplates(
  templates: ProjectionTemplate[],
  classes: ProjectionClass[],
  excluded: Set<string>,
  afterDate: string,
): Record<string, string[]> {
  const byUser = new Map<string, ProjectionTemplate[]>();
  for (const t of templates) {
    if (!t.class_type || t.waitlist_only) continue; // marcador o solo espera
    (byUser.get(t.user_id) || byUser.set(t.user_id, []).get(t.user_id)!).push(t);
  }
  // Periodos de cada socio, incluidos los marcadores (tapan a "Siempre")
  const periodsByUser = new Map<string, TemplatePeriod[]>();
  for (const t of templates) {
    const list = periodsByUser.get(t.user_id) || periodsByUser.set(t.user_id, []).get(t.user_id)!;
    const p = { from: t.valid_from, until: t.valid_until };
    if (!list.some((q) => periodKey(q) === periodKey(p))) list.push(p);
  }

  const out: Record<string, string[]> = {};
  for (const c of classes) {
    if (c.class_date <= afterDate) continue;
    const dow = new Date(`${c.class_date}T00:00:00`).getDay();
    const users: string[] = [];
    byUser.forEach((rows, userId) => {
      if (excluded.has(`${userId}|${c.id}`)) return;
      const eff = effectivePeriod(periodsByUser.get(userId)!, c.class_date);
      if (!eff) return;
      const key = periodKey(eff);
      const match = rows.some((t) =>
        periodKey({ from: t.valid_from, until: t.valid_until }) === key &&
        t.day_of_week === dow && t.class_time === c.class_time && t.class_type === c.class_type);
      if (match) users.push(userId);
    });
    if (users.length > 0) out[c.id] = users;
  }
  return out;
}

/** Carga plantillas, reservas y bajas de esas clases y devuelve los previstos por clase. */
export async function loadTemplateProjection(classes: ProjectionClass[]): Promise<Record<string, string[]>> {
  const afterDate = projectionStartAfter();
  const far = classes.filter((c) => c.class_date > afterDate);
  if (far.length === 0) return {};
  const ids = far.map((c) => c.id);

  const [tplRes, bookRes, cancRes] = await Promise.all([
    supabase.from('booking_templates')
      .select('user_id, day_of_week, class_time, class_type, valid_from, valid_until, waitlist_only')
      .eq('is_active', true),
    supabase.from('bookings').select('user_id, class_id').in('class_id', ids),
    supabase.from('booking_cancellations').select('user_id, class_id').in('class_id', ids),
  ]);
  if (tplRes.error) throw tplRes.error;
  const templates = (tplRes.data || []) as ProjectionTemplate[];

  // Sin plan, smart-action no reserva: tampoco se prevé
  const userIds = Array.from(new Set(templates.map((t) => t.user_id)));
  const { data: withPlan } = userIds.length > 0
    ? await supabase.from('profiles').select('id').in('id', userIds).not('plan_id', 'is', null)
    : { data: [] as { id: string }[] };
  const active = new Set((withPlan || []).map((p: any) => p.id as string));

  const excluded = new Set<string>();
  [...(bookRes.data || []), ...(cancRes.data || [])].forEach((r: any) => excluded.add(`${r.user_id}|${r.class_id}`));
  return projectTemplates(templates.filter((t) => active.has(t.user_id)), far, excluded, afterDate);
}
