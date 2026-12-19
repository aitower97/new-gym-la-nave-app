import { Platform } from 'react-native';
import { supabase } from '../lib/supabase';
import type { AppVersionConfig } from './appVersionCompare';
import type { AppContentRow } from './appContentModel';

/**
 * Arranque en una sola petición (app_start): rol, versión mínima, contenido de
 * portada y ajustes. Antes eran cuatro peticiones a la vez al abrir, y en el
 * servidor gratuito cada una tiene que despertar una conexión (~2 s tras un
 * rato sin uso). Ver docs/PLAN-RENDIMIENTO.md.
 *
 * Una vez por arranque y cuenta: quien llega antes la pide y los demás
 * reutilizan la respuesta. Si falla, cada módulo vuelve a su consulta de
 * siempre (null = "pídelo tú").
 */
export interface AppStart {
  role: 'user' | 'admin' | null;
  version: AppVersionConfig | null;
  content: AppContentRow[];
  settings: Record<string, string>;
}

let cached: { userId: string | null; value: Promise<AppStart | null> } | null = null;

export async function loadAppStart(): Promise<AppStart | null> {
  // Espera a que la sesión guardada esté lista: así el rol es el de la cuenta
  const { data: { session } } = await supabase.auth.getSession();
  const userId = session?.user.id ?? null;
  if (cached && cached.userId === userId) return cached.value;

  const value = (async () => {
    try {
      const { data, error } = await supabase.rpc('app_start', { p_platform: Platform.OS });
      if (error || !data) return null;
      const d = data as Partial<AppStart>;
      return {
        role: d.role === 'admin' || d.role === 'user' ? d.role : null,
        version: d.version ?? null,
        content: Array.isArray(d.content) ? d.content : [],
        settings: d.settings ?? {},
      };
    } catch {
      return null;
    }
  })();
  cached = { userId, value };
  // Un fallo no se queda guardado: el siguiente que la pida lo reintenta
  value.then((v) => { if (!v && cached?.value === value) cached = null; });
  return value;
}

/** Al cerrar sesión: lo siguiente se pide con la nueva cuenta. */
export function clearAppStart(): void {
  cached = null;
}
