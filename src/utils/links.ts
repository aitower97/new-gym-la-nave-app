/**
 * Trocea un texto en partes normales y enlaces (http(s)://… o www.…), para
 * que los mensajes del admin se puedan pulsar. Sin la puntuación final que
 * suele ir pegada a un enlace ("…en https://x.com/y." → sin el punto).
 */
export type TextPart = { text: string; url?: string };

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"]+/gi;
const TRAILING = /[.,;:!?)\]}'»”]+$/;

export function splitLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    let raw = m[0];
    const trail = raw.match(TRAILING)?.[0] ?? '';
    if (trail) raw = raw.slice(0, raw.length - trail.length);
    if (!raw.replace(/^(https?:\/\/|www\.)/i, '')) continue;
    const start = m.index!;
    if (start > last) parts.push({ text: text.slice(last, start) });
    parts.push({ text: raw, url: /^www\./i.test(raw) ? `https://${raw}` : raw });
    last = start + raw.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}
