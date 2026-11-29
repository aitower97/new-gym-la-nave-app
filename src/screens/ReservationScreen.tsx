import { RouteProp } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Dimensions,
  InteractionManager,
  ScrollView,
  View,
} from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WavesIcon } from '../components/Icons';
import { Bone, ClassCard, ContextBar, DaySelector, EmptyState, ScreenHeader, SkeletonClassTimeline, SkeletonGroup } from '../components/ui';
import { supabase } from '../lib/supabase';
import { Colors, MAX_CONTENT_WIDTH, moderateScale, scale as s } from '../theme';
import { ClassWithBookings, RootStackParamList, User } from '../types/navigation';
import { loadCancellations } from '../utils/cancellationsData';
import { getCached, setCached } from '../utils/screenCache';
import { isUserAdmin, getCurrentUser } from '../utils/auth';
import { createNotification, createNotificationsForUsers } from '../utils/notifications';
import { checkBookingAllowed } from '../utils/planEnforcement';
import { WaitlistEntry, checkCanJoinWaitlist, getMyWaitlistEntries, joinWaitlist, leaveWaitlist } from '../utils/waitlist';
import { onWaitlistMoveResolved } from '../utils/waitlistMoves';
import { toDateStr } from '../utils/planPayments';
import { DEFAULT_CUTOFF_HOURS, getBookingCutoffHours, getUnlockDate, isWithinCutoff, DEFAULT_MAX_CLASSES_PER_DAY, getMaxClassesPerDay } from '../utils/bookingSettings';
import { useTutorialTarget } from '../tutorial/TutorialContext';
import { useRefreshOnReturn, useTransitionDone } from '../hooks/useScreenTransition';
import { nextAttendance, setAttendance } from '../utils/attendance';
import { getPublicName } from '../utils/user';
import { classTypeColorMap, DEFAULT_CLASS_TYPE_COLOR, getClassTypes } from '../utils/classTypes';
import { loadTemplateProjection } from '../utils/templateProjection';

import { rowEntering } from '../utils/listAnimation';

type Props = {
  navigation: NativeStackNavigationProp<RootStackParamList, 'Reservation'>;
  route: RouteProp<RootStackParamList, 'Reservation'>;
};

const DAY_NAMES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

function generateWeekDays(daysAhead = 60): Date[] {
  const days: Date[] = [];
  const today = new Date();
  for (let i = -30; i <= daysAhead; i++) {
    const date = new Date(today);
    date.setDate(today.getDate() + i);
    days.push(date);
  }
  return days;
}

const WEEK_DAYS = generateWeekDays();
/** El admin ve hasta la última clase creada (con tope, por si alguien crea clases a años vista) */
const ADMIN_MAX_DAYS_AHEAD = 400;

// ─── MAIN SCREEN ─────────────────────────────────────────────────────
export default function ReservationScreen({ navigation, route }: Props) {
  const { email, name } = route.params;
  const insets = useSafeAreaInsets();
  const transitionDone = useTransitionDone(navigation);
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [classes, setClasses] = useState<ClassWithBookings[]>([]);
  // Día al que pertenecen `classes`: al cambiar de día, hasta que llegan las
  // nuevas no se pintan las del día anterior bajo la fecha nueva
  const [classesDate, setClassesDate] = useState('');
  // true desde el principio: si no, al llegar userId se ve un instante
  // "Día de descanso" antes de que loadClasses marque la carga
  const [loading, setLoading] = useState(true);
  const [userId, setUserId] = useState<string>('');
  const [isAdmin, setIsAdmin] = useState(false);
  const [cutoffHours, setCutoffHours] = useState(DEFAULT_CUTOFF_HOURS);
  const [typeColors, setTypeColors] = useState<Record<string, string>>({});
  // Solo puede haber una: la base impide estar en dos listas a la vez.
  // Colas en las que está el socio, por clase (puede estar en varias)
  const [misEsperas, setMisEsperas] = useState<Record<string, WaitlistEntry>>({});
  const [maxPerDay, setMaxPerDay] = useState(DEFAULT_MAX_CLASSES_PER_DAY);
  // Días del selector: el socio, de −30 a +60; el admin, hasta la última clase
  const [days, setDays] = useState<Date[]>(WEEK_DAYS);
  // Usuario, rol y antelación resueltos: hasta entonces no se carga nada, para
  // no pedir las clases tres veces seguidas al abrir la pantalla.
  const [ready, setReady] = useState(false);
  // Cada carga lleva un número: si el socio cambia de día rápido, la
  // respuesta de un día anterior no pisa la del día que está mirando.
  const loadSeqRef = useRef(0);

  const daysScrollRef = useRef<ScrollView>(null);
  const currentDayIndexRef = useRef<number>(-1);
  const classListRef = useTutorialTarget('reservation-class-list');
  const daySelectorRef = useTutorialTarget('reservation-day-selector');

  const { width: screenWidth } = Dimensions.get('window');
  const dayWidth = (screenWidth - 40) / 7;

  const todayIndex = (() => {
    const today = new Date().toDateString();
    return days.findIndex(d => d.toDateString() === today);
  })();

  const performScroll = (dayIndex: number, animated: boolean) => {
    if (!daysScrollRef.current || dayIndex === -1) return;
    const scrollX = (dayIndex * dayWidth) - (screenWidth / 2) + (dayWidth / 2);
    daysScrollRef.current.scrollTo({ x: Math.max(0, scrollX), animated });
    currentDayIndexRef.current = dayIndex;
  };

  useEffect(() => {
    let isMounted = true;
    async function initialize() {
      // En paralelo: nada de esto depende de lo demás.
      const [user, admin, hours, maxDia] = await Promise.all([
        getCurrentUser(),
        isUserAdmin(),
        getBookingCutoffHours(),
        getMaxClassesPerDay(),
      ]);
      if (!isMounted) return;
      if (user) setUserId(user.id);
      setIsAdmin(admin);
      setCutoffHours(hours);
      setMaxPerDay(maxDia);
      setReady(!!user);
      getClassTypes().then((data) => { if (isMounted) setTypeColors(classTypeColorMap(data)); }).catch(() => {});
      if (admin) {
        // El admin ve todo el año: tantos días como clases haya creadas
        supabase.from('classes').select('class_date').order('class_date', { ascending: false }).limit(1).maybeSingle()
          .then(({ data }) => {
            if (!isMounted || !data?.class_date) return;
            const ahead = Math.ceil((new Date(`${data.class_date}T12:00:00`).getTime() - Date.now()) / 86_400_000);
            if (ahead > 60) setDays(generateWeekDays(Math.min(ahead, ADMIN_MAX_DAYS_AHEAD)));
          }, () => {});
      }
      InteractionManager.runAfterInteractions(() => {
        if (!isMounted) return;
        setTimeout(() => { if (isMounted) performScroll(todayIndex, false); }, 100);
      });
    }
    initialize();
    return () => { isMounted = false; };
  }, []);

  useEffect(() => {
    // Cambio de día: si se precargó hace nada, sale sin volver a pedirlo
    if (ready) loadClasses(false);
  }, [selectedDate, ready]);

  // Al contestar el "estás dentro" (modal global) cambian reservas y colas
  useEffect(() => {
    if (!ready) return;
    return onWaitlistMoveResolved(() => loadClasses());
  }, [ready, selectedDate, isAdmin]);

  // Al volver (al abrir ya carga el efecto de arriba), tras la animación
  useRefreshOnReturn(navigation, () => { if (ready) loadClasses(); });

  type DayData = { classes: ClassWithBookings[]; misEsperas: Record<string, WaitlistEntry>; at?: number };
  const dayCacheKey = (dateStr: string) => `reservas:${isAdmin ? 'admin' : userId}:${dateStr}`;

  /**
   * Carga el día elegido. Lo último que se vio de ese día sale al instante;
   * si se precargó hace nada (día de al lado) no se vuelve a pedir.
   */
  async function loadClasses(force = true) {
    const seq = ++loadSeqRef.current;
    // toDateStr usa año/mes/día LOCALES del día elegido en el selector —
    // toISOString() convierte a UTC antes de recortar la fecha, y en
    // España (UTC+1/+2) eso desplaza medianoche local al día ANTERIOR: se
    // pedían las clases del día equivocado (p. ej. tocar "sábado" traía
    // las clases reales del viernes, un día real con clases).
    const dateStr = toDateStr(selectedDate);
    const cacheKey = dayCacheKey(dateStr);

    // Si nunca se ha visto, lista vacía + ruedecita (nunca las clases del día anterior).
    const cachedDay = getCached<DayData>(cacheKey);
    if (cachedDay) {
      setClasses(cachedDay.classes);
      setClassesDate(dateStr);
      if (!isAdmin) setMisEsperas(cachedDay.misEsperas);
      setLoading(false);
      if (!force && Date.now() - (cachedDay.at ?? 0) < 30_000) {
        prefetchNeighbours(dateStr);
        return;
      }
    } else {
      setClasses([]);
      setClassesDate(dateStr);
      setLoading(true);
    }
    const stale = () => seq !== loadSeqRef.current;

    try {
      const day = await fetchDay(dateStr);
      if (stale()) return;
      setClasses(day.classes);
      setClassesDate(dateStr);
      if (!isAdmin) setMisEsperas(day.misEsperas);
      setCached(cacheKey, day);
      prefetchNeighbours(dateStr);
    } catch (error: any) {
      console.error('Error loading classes:', error);
    } finally {
      if (!stale()) setLoading(false);
    }
  }

  /**
   * Día anterior y siguiente, por detrás: al tocarlos ya están. Solo socios
   * (el admin pide más por día) y solo si no se tienen recientes.
   */
  function prefetchNeighbours(dateStr: string) {
    if (isAdmin) return;
    const base = new Date(`${dateStr}T12:00:00`);
    for (const delta of [-1, 1]) {
      const d = new Date(base);
      d.setDate(d.getDate() + delta);
      const key = dayCacheKey(toDateStr(d));
      const cached = getCached<DayData>(key);
      if (cached && Date.now() - (cached.at ?? 0) < 60_000) continue;
      fetchDay(toDateStr(d)).then((day) => setCached(key, day)).catch(() => {});
    }
  }

  /** Un día entero, listo para pintar. */
  async function fetchDay(dateStr: string): Promise<DayData> {
    // Un viaje para todo el día (day_schedule: clases, apuntados con apodo y
    // foto, y quién espera) y mis colas en paralelo. Antes eran tres tandas
    // seguidas, y en Android cada tanda se nota.
    // Mis colas vienen en la misma respuesta (my_waitlist): una petición por día
    const dayRes = await supabase.rpc('day_schedule', { p_date: dateStr });
    if (dayRes.error) throw dayRes.error;
    const day = (dayRes.data || {}) as {
      classes?: any[]; roster?: any[]; waitlist?: any[];
      my_waitlist?: { class_id: string; posicion: number; total: number }[];
    };
    const misEsperasNuevas: Record<string, WaitlistEntry> = isAdmin || !userId
      ? {}
      : day.my_waitlist
        ? Object.fromEntries(day.my_waitlist.map((f) => [f.class_id, { classId: f.class_id, position: f.posicion ?? 1, total: f.total ?? 1 }]))
        : await getMyWaitlistEntries();
    const classesData = (day.classes || []) as any[];
    if (classesData.length === 0) return { classes: [], misEsperas: misEsperasNuevas, at: Date.now() };

    const classIds = classesData.map((c: any) => c.id);
    // Apuntados: solo apodo y foto (class_roster). Cola: igual
    // (class_waitlist_public). Nunca nombre completo/email/teléfono.
    const rosterData = day.roster || [];
    const esperasRes = { data: day.waitlist || [] };

    // Solo admin, en paralelo: nombre completo y email (la
    // RLS de profiles se lo permite; el resto no recibe esos campos) y bajas.
    const fullById: Record<string, { full_name: string | null; email: string | null }> = {};
    // Asistencia marcada, por clase y socio (solo admin)
    const attendedBy: Record<string, boolean | null> = {};
    let bajas: Awaited<ReturnType<typeof loadCancellations>> = {};
    // Solo admin: reservas de bookings, nombre/foto de cada uno y previstos por plantilla
    let adminBookings: { class_id: string; user_id: string }[] | null = null;
    let plannedByClass: Record<string, string[]> = {};
    const publicById: Record<string, { name: string; avatar: string | null }> = {};
    if (isAdmin) {
      // Apuntados y gente en cola: el admin ve el nombre completo de todos
      const userIds = Array.from(new Set([
        ...rosterData.map((r: any) => r.user_id),
        ...((esperasRes.data || []) as any[]).map((e: any) => e.user_id),
      ]));
      // Las reservas, de bookings: class_roster solo llega a 60 días y el
      // admin ve todo el año
      const [bookingsRes, projection] = await Promise.all([
        supabase.from('bookings').select('class_id, user_id, attended, created_at').in('class_id', classIds).order('created_at'),
        loadTemplateProjection(classesData).catch(() => ({} as Record<string, string[]>)),
      ]);
      adminBookings = (bookingsRes.data || []) as any[];
      plannedByClass = projection;
      const bookedByClass: Record<string, string[]> = {};
      adminBookings.forEach((b: any) => { (bookedByClass[b.class_id] ||= []).push(b.user_id); });
      const allIds = Array.from(new Set([
        ...userIds,
        ...adminBookings.map((b: any) => b.user_id),
        ...Object.values(projection).flat(),
      ]));
      const [fullRes, bajasRes] = await Promise.all([
        allIds.length > 0
          ? supabase.from('profiles').select('id, username, full_name, email, avatar_url').in('id', allIds)
          : Promise.resolve({ data: [] as any[] }),
        loadCancellations(classesData, bookedByClass),
      ]);
      (fullRes.data || []).forEach((p: any) => {
        fullById[p.id] = { full_name: p.full_name, email: p.email };
        publicById[p.id] = { name: getPublicName(p), avatar: p.avatar_url ?? null };
      });
      adminBookings.forEach((b: any) => { attendedBy[`${b.class_id}:${b.user_id}`] = b.attended ?? null; });
      bajas = bajasRes;
    }

    const porClase: Record<string, { id: string; name: string; avatar: string | null; fullName: string | null }[]> = {};
    for (const e of ((esperasRes.data || []) as any[])) {
      (porClase[e.class_id] ||= []).push({
        id: e.user_id,
        // Apodo o nombre de pila (lo resuelve class_waitlist_public); mismo
        // criterio y mismo "Usuario" de reserva que los apuntados
        name: getPublicName(e),
        avatar: e.avatar_url ?? null,
        fullName: fullById[e.user_id]?.full_name || null,
      });
    }

    const now = new Date();
    const classesWithBookings: ClassWithBookings[] = classesData.map((cls: any) => {
      // Admin: de bookings (todo el año); socio: de class_roster (apodo y foto)
      const classBookings = adminBookings
        ? adminBookings.filter((b) => b.class_id === cls.id)
            .map((b) => ({ user_id: b.user_id, ...publicById[b.user_id] }))
        : rosterData.filter((r: any) => r.class_id === cls.id)
            .map((r: any) => ({ user_id: r.user_id, name: getPublicName(r), avatar: r.avatar_url || null }));
      const bookedUsers: User[] = classBookings.map((r: any) => ({
        id: r.user_id,
        name: r.name ?? 'Usuario',
        avatar: r.avatar || null,
        fullName: fullById[r.user_id]?.full_name || null,
        email: fullById[r.user_id]?.email || null,
        ...(isAdmin ? { attended: attendedBy[`${cls.id}:${r.user_id}`] ?? null } : null),
      }));
      const isBookedByMe = classBookings.some((r: any) => r.user_id === userId);
      const classDateTime = new Date(`${cls.class_date}T${cls.class_time}`);
      const isFinished = classDateTime < now;
      const isFull = classBookings.length >= cls.max_spots;
      let status: 'available' | 'full' | 'finished' = 'available';
      if (isFinished) status = 'finished';
      else if (isFull) status = 'full';
      // El admin siempre ve las clases desbloqueadas (gestiona sin la restricción de antelación).
      const unlockAt = !isAdmin && !isFinished && isWithinCutoff(cls.class_date, cls.class_time, cutoffHours, now)
        ? getUnlockDate(cls.class_date, cls.class_time, cutoffHours).toISOString()
        : null;
      return {
        ...cls, bookedUsers, status, isBookedByMe, unlockAt,
        waitlistUsers: porClase[cls.id] || [],
        ...(isAdmin ? {
          cancellations: bajas[cls.id] || [],
          plannedUsers: (plannedByClass[cls.id] || []).map((id) => ({
            id, name: publicById[id]?.name ?? 'Usuario', avatar: publicById[id]?.avatar ?? null,
            fullName: fullById[id]?.full_name || null,
          })),
        } : null),
      } as ClassWithBookings;
    });

    return { classes: classesWithBookings, misEsperas: misEsperasNuevas, at: Date.now() };
  }

  /** Apuntarse o salir de la lista de espera de una clase llena. */
  async function handleWaitlist(classId: string) {
    try {
      if (misEsperas[classId]) {
        await leaveWaitlist(userId, classId);
        setMisEsperas(prev => { const next = { ...prev }; delete next[classId]; return next; });
        await loadClasses();
        return;
      }

      const check = await checkCanJoinWaitlist(userId, classId);
      if (!check.allowed) {
        Alert.alert('No puedes apuntarte', check.reason);
        return;
      }

      // Sin preguntas al apuntarse: si se libera plaza entra directo (y si
      // tenía otra clase ese día se le cambia); luego la app le deja
      // mantenerlo o volver (WaitlistMoveModal).
      await joinWaitlist(userId, classId);
      Alert.alert('En lista de espera', 'Si se libera plaza, entras.');
      await loadClasses();
    } catch (error: any) {
      Alert.alert('Error', error.message);
    }
  }

  async function handleBook(classId: string, className: string, classTime: string) {
    if (isAdmin) { Alert.alert('Modo administrador', 'No puedes reservar desde la vista de administrador.'); return; }
    const classItem = classes.find(c => c.id === classId);
    if (!classItem) return;
    try {
      if (classItem.isBookedByMe) {
        // Confirmación con día y hora: antes se cancelaba al primer toque, y
        // un toque sin querer (caso real: una socia perdió su plaza en una
        // clase llena) no tenía vuelta atrás.
        const dia = new Date(`${classItem.class_date}T00:00:00`)
          .toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
        Alert.alert(
          '¿Cancelar la reserva?',
          `${className} · ${dia} a las ${classTime.slice(0, 5)}` +
            (classItem.status === 'full' || classItem.bookedUsers.length >= classItem.max_spots
              ? '\n\nEstá llena: si cancelas, puede que no recuperes la plaza.'
              : ''),
          [
            { text: 'No, mantener', style: 'cancel' },
            {
              text: 'Sí, cancelar',
              style: 'destructive',
              onPress: async () => {
                try {
                  const { error } = await supabase.from('bookings').delete().eq('class_id', classId).eq('user_id', userId);
                  if (error) throw error;
                  Alert.alert('Cancelado', 'Reserva cancelada');
                  await loadClasses();
                } catch (e: any) {
                  Alert.alert('Error', e.message);
                }
              },
            },
          ]
        );
        return;
      } else {
        // Hasta el máximo diario se añade; al llegar al máximo, se ofrece cambiar
        const delDia = classes.filter(c => c.isBookedByMe);
        const existingBooking = delDia.length >= maxPerDay ? delDia[0] : undefined;
        if (existingBooking) {
          const check = await checkBookingAllowed(userId, classItem.class_date, classItem.class_time);
          if (!check.allowed) {
            Alert.alert('No se puede reservar', check.reason);
            return;
          }
          const cambiar = async (vieja: ClassWithBookings) => {
            try {
              const { error: deleteError } = await supabase.from('bookings').delete().eq('class_id', vieja.id).eq('user_id', userId);
              if (deleteError) throw deleteError;
              const { error: insertError } = await supabase.from('bookings').insert({ class_id: classId, user_id: userId });
              if (insertError) throw insertError;
              Alert.alert('¡Cambiado!', `Reserva movida de las ${vieja.class_time.slice(0, 5)} a las ${classTime.slice(0, 5)}`);
              await loadClasses();
            } catch (error: any) {
              Alert.alert('Error', error.message);
              await loadClasses();
            }
          };
          // Con una sola clase ese día se cambia esa; con varias, elige cuál
          Alert.alert(
            'Cambiar reserva',
            delDia.length === 1
              ? `Ya tienes reserva a las ${existingBooking.class_time.slice(0, 5)}.

¿Quieres cambiarla por la de las ${classTime.slice(0, 5)}?`
              : `¿Cuál cambias por la de las ${classTime.slice(0, 5)}?`,
            [
              { text: 'Cancelar', style: 'cancel' },
              ...delDia.map(vieja => ({
                text: delDia.length === 1 ? 'Cambiar' : `La de las ${vieja.class_time.slice(0, 5)}`,
                onPress: () => cambiar(vieja),
              })),
            ]
          );
        } else {
          const check = await checkBookingAllowed(userId, classItem.class_date, classItem.class_time);
          if (!check.allowed) {
            Alert.alert('No se puede reservar', check.reason);
            return;
          }
          const { error } = await supabase.from('bookings').insert({ class_id: classId, user_id: userId });
          if (error) throw error;
          // Si la reserva sale de la prueba gratuita conviene decirlo: si no,
          // el socio gasta su única clase sin saber que lo era.
          if (check.freeTrial) {
            Alert.alert(
              '¡Reservado! Esta es tu clase de prueba',
              `${className} - ${classTime.slice(0, 5)}

Si no puedes venir, cancélala antes y la recuperas.`
            );
          } else {
            Alert.alert('¡Reservado!', `${className} - ${classTime.slice(0, 5)}` +
              (delDia.length > 0 ? `\n\nEse día también tienes la de las ${delDia.map(c => c.class_time.slice(0, 5)).join(' y ')}.` : ''));
          }
          await loadClasses();
        }
      }
    } catch (error: any) {
      Alert.alert('Error', error.message);
    }
  }

  async function handleDeleteClass(classId: string) {
    try {
      const classItem = classes.find(c => c.id === classId);
      const affectedUserIds = classItem?.bookedUsers.map(u => u.id) || [];

      const { data: bookings } = await supabase.from('bookings').select('id').eq('class_id', classId);
      if (bookings && bookings.length > 0) {
        await supabase.from('bookings').delete().in('id', bookings.map(b => b.id));
      }
      const { error } = await supabase.from('classes').delete().eq('id', classId);
      if (error) throw error;

      if (affectedUserIds.length > 0 && classItem) {
        const date = new Date(classItem.class_date + 'T00:00:00');
        const formattedDate = date.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
        createNotificationsForUsers(affectedUserIds, {
          type: 'class_cancelled',
          title: 'Clase cancelada',
          message: `La clase de ${classItem.class_type} del ${formattedDate} a las ${classItem.class_time.slice(0, 5)} ha sido cancelada.`,
          classId,
        });
      }

      Alert.alert('Eliminada', 'Clase eliminada correctamente');
      loadClasses();
    } catch (error: any) {
      Alert.alert('Error', error.message);
    }
  }

  async function handleRemoveUser(classId: string, targetUserId: string) {
    try {
      const { data: booking, error: fetchError } = await supabase.from('bookings').select('id').eq('class_id', classId).eq('user_id', targetUserId).single();
      if (fetchError || !booking) { Alert.alert('Error', 'No se encontró la reserva'); return; }
      const { error } = await supabase.from('bookings').delete().eq('id', booking.id);
      if (error) throw error;
      const { data: check } = await supabase.from('bookings').select('id').eq('id', booking.id).maybeSingle();
      if (check) { Alert.alert('Sin permisos', 'No tienes permiso.'); return; }

      const classItem = classes.find(c => c.id === classId);
      if (classItem) {
        const date = new Date(classItem.class_date + 'T00:00:00');
        const formattedDate = date.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
        createNotification({
          userId: targetUserId,
          type: 'booking_removed',
          title: 'Reserva cancelada',
          message: `El administrador ha cancelado tu reserva en la clase de ${classItem.class_type} del ${formattedDate} a las ${classItem.class_time.slice(0, 5)}.`,
          classId,
        });
      }

      loadClasses();
    } catch (error: any) {
      Alert.alert('Error', error.message);
    }
  }

  // Asistencia (admin, clase ya empezada): se ve al momento y, si falla, se deshace.
  async function handleAttendance(classId: string, targetUserId: string, pressed: boolean) {
    const user = classes.find(c => c.id === classId)?.bookedUsers.find(u => u.id === targetUserId);
    if (!user) return;
    const previous = user.attended ?? null;
    const next = nextAttendance(previous, pressed);
    const apply = (value: boolean | null) => setClasses(list => list.map(c => c.id !== classId ? c : {
      ...c, bookedUsers: c.bookedUsers.map(u => (u.id === targetUserId ? { ...u, attended: value } : u)),
    }));
    apply(next);
    try {
      const { data: booking, error } = await supabase.from('bookings').select('id').eq('class_id', classId).eq('user_id', targetUserId).single();
      if (error || !booking) throw error ?? new Error('not_found');
      const result = await setAttendance(booking.id, next);
      if (result !== 'ok') throw new Error(result);
    } catch (error) {
      console.error('Error marcando asistencia:', error);
      apply(previous);
      Alert.alert('Error', 'No se pudo guardar.');
    }
  }

  const handleDayPress = (date: Date, index: number) => {
    setSelectedDate(date);
    setExpandedId(null);
    performScroll(index, true);
  };

  if (!userId) {
    // Mientras se sabe quién es: la forma de la pantalla (cabecera, días,
    // barra de contexto y clases) en sombreado, no una rueda. Mismas medidas
    // que ScreenHeader, DaySelector y ContextBar para que nada salte.
    const skeletonDay = (Math.min(screenWidth, MAX_CONTENT_WIDTH) - 40) / 7;
    return (
      <View style={{ flex: 1, backgroundColor: '#0a0f1a' }}>
        <View style={{ flex: 1, alignSelf: 'center', width: '100%', maxWidth: MAX_CONTENT_WIDTH }}>
          <SkeletonGroup>
            <View style={{
              flexDirection: 'row', alignItems: 'center', gap: s(12),
              paddingTop: insets.top + s(12), paddingBottom: s(16), paddingHorizontal: s(20),
              borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.07)',
            }}>
              <Bone width={s(40)} height={s(40)} radius={s(20)} />
              <View style={{ flex: 1, gap: 6 }}>
                <Bone width="60%" height={moderateScale(20)} />
                <Bone width="45%" height={13} />
              </View>
            </View>
            <View style={{ flexDirection: 'row', gap: 4, paddingHorizontal: 20, paddingVertical: 8, overflow: 'hidden' }}>
              {[0, 1, 2, 3, 4, 5, 6].map(i => <Bone key={i} width={skeletonDay - 4} height={64} radius={12} />)}
            </View>
            <View style={{ marginTop: 20, paddingHorizontal: 20, paddingBottom: 16 }}>
              <Bone width="50%" height={16} />
            </View>
          </SkeletonGroup>
          <View style={{ paddingTop: 20, paddingLeft: 8, paddingRight: 20 }}>
            <SkeletonClassTimeline />
          </View>
        </View>
      </View>
    );
  }

  // Lo que se pinta: las clases del día elegido. Si el estado aún es del día
  // anterior (el efecto corre tras pintar), sale lo precargado de ese día.
  const selectedStr = toDateStr(selectedDate);
  const shownClasses: ClassWithBookings[] | null = classesDate === selectedStr
    ? classes
    : getCached<DayData>(dayCacheKey(selectedStr))?.classes ?? null;
  const dateLabel = `${DAY_NAMES[selectedDate.getDay()]} ${selectedDate.getDate()} · ${selectedDate.toLocaleDateString('es-ES', { month: 'long' })}`;

  return (
    <View style={{ flex: 1, backgroundColor: '#0a0f1a' }}>
      <View style={{ flex: 1, backgroundColor: '#0a0f1a', alignSelf: 'center', width: '100%', maxWidth: MAX_CONTENT_WIDTH }}>

        {/* Header - componente migrado */}
        <ScreenHeader
          title={isAdmin ? 'Clases del día' : 'Reservar Clases'}
          subtitle={isAdmin ? 'Vista de entrenador' : 'Encuentra tu próximo entrenamiento'}
          onBack={() => navigation.goBack()}
          topInset={insets.top}
        />

        {/* Days selector - componente migrado */}
        <View ref={daySelectorRef} collapsable={false}>
          <DaySelector
            ref={daysScrollRef}
            days={days}
            selectedDate={selectedDate}
            onSelect={handleDayPress}
            dayWidth={dayWidth}
          />
        </View>

        {/* Context bar - componente migrado, con pulso animado */}
        <ContextBar dateLabel={dateLabel} count={shownClasses?.length ?? 0} loading={loading || !shownClasses} />

        {/* Timeline */}
        <View ref={classListRef} collapsable={false} style={{ flex: 1 }}>
        <ScrollView style={{ flex: 1, paddingTop: 20, paddingLeft: 8, paddingRight: 20 }} showsVerticalScrollIndicator={false}>
          {!transitionDone || !shownClasses || (loading && shownClasses.length === 0) ? (
            <SkeletonClassTimeline />
          ) : shownClasses.length === 0 ? (
            <EmptyState
              icon={<WavesIcon size={s(36)} color={Colors.textMuted} strokeWidth={1.5} />}
              title="Día de descanso"
              subtitle="No hay clases programadas"
            />
          ) : (
            shownClasses.map((classItem, index) => (
              <Animated.View
                key={classItem.id}
                entering={rowEntering(index, 0, 50)}
                style={{ flexDirection: 'row', gap: 0, marginBottom: 16 }}
              >
                <View style={{ width: 52, flexShrink: 0, alignItems: 'center', paddingTop: 2 }}>
                  <Animated.Text
                    style={{
                      fontSize: 13, fontWeight: '600', color: 'rgba(255,255,255,0.4)',
                      letterSpacing: -0.3, fontFamily: 'monospace',
                    }}
                  >
                    {classItem.class_time.slice(0, 5)}
                  </Animated.Text>
                  {index < shownClasses.length - 1 && (
                    <View style={{ width: 2, flex: 1, backgroundColor: 'rgba(255,255,255,0.06)', marginTop: 8, borderRadius: 1 }} />
                  )}
                </View>

                <ClassCard
                  classItem={classItem}
                  isExpanded={expandedId === classItem.id}
                  isAdmin={isAdmin}
                  classes={classes}
                  accentColor={typeColors[classItem.name] ?? DEFAULT_CLASS_TYPE_COLOR}
                  onToggle={() => setExpandedId(prev => (prev === classItem.id ? null : classItem.id))}
                  onBook={() => handleBook(classItem.id, classItem.name, classItem.class_time)}
                  waitlistPosition={misEsperas[classItem.id]?.position ?? null}
                  maxClassesPerDay={maxPerDay}
                  onWaitlist={isAdmin ? undefined : () => handleWaitlist(classItem.id)}
                  onAddUser={() => navigation.navigate('AdminClassPreBook', { classId: classItem.id })}
                  onOpenDetail={isAdmin ? () => navigation.navigate('AdminClassDetail', { classId: classItem.id }) : undefined}
                  onDelete={() => Alert.alert(
                    'Eliminar clase',
                    `¿Eliminar ${classItem.name} (${classItem.class_time.slice(0, 5)})? Se cancelarán todas las reservas.`,
                    [
                      { text: 'Cancelar', style: 'cancel' },
                      { text: 'Eliminar', style: 'destructive', onPress: () => handleDeleteClass(classItem.id) },
                    ]
                  )}
                  onAttendance={isAdmin ? (uid, pressed) => handleAttendance(classItem.id, uid, pressed) : undefined}
                  onRemoveUser={(uid) => Alert.alert(
                    'Quitar usuario',
                    '¿Quitar a este usuario de la clase?',
                    [
                      { text: 'Cancelar', style: 'cancel' },
                      { text: 'Quitar', style: 'destructive', onPress: () => handleRemoveUser(classItem.id, uid) },
                    ]
                  )}
                />
              </Animated.View>
            ))
          )}
          <View style={{ height: insets.bottom + 100 }} />
        </ScrollView>
        </View>
      </View>
    </View>
  );
}
