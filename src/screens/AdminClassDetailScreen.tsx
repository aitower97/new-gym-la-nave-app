import { RouteProp } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Keyboard,
  KeyboardEvent,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import Animated, { FadeInDown, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon, EditIcon, LockIcon, RefreshIcon, StarIcon, TrashIcon, UsersIcon, XIcon } from '../components/Icons';
import { supabase } from '../lib/supabase';
import { Colors, MAX_CONTENT_WIDTH, Radius, moderateScale, scale } from '../theme';
import { RootStackParamList } from '../types/navigation';
import { createNotificationsForUsers } from '../utils/notifications';
import { Avatar, Bone, Button, ScreenHeader, SkeletonGroup, SpringPressable } from '../components/ui';
import { useRequireAdmin } from '../hooks/useRequireAdmin';
import { useRefreshOnReturn, useTransitionDone } from '../hooks/useScreenTransition';
import { getDisplayName } from '../utils/user';
import { ClassCancellation, loadCancellations } from '../utils/cancellationsData';
import { CancellationList } from '../components/classes/CancellationList';
import { getCached, setCached } from '../utils/screenCache';
import { getCurrentUser } from '../utils/auth';
import { Attendance, classHasStarted, nextAttendance, setAttendance } from '../utils/attendance';
import { loadTemplateProjection, TEMPLATE_NIGHTLY_HORIZON_DAYS } from '../utils/templateProjection';

import { rowEntering } from '../utils/listAnimation';

type Props = {
  navigation: NativeStackNavigationProp<RootStackParamList, 'AdminClassDetail'>;
  route: RouteProp<RootStackParamList, 'AdminClassDetail'>;
};

interface ClassDetail {
  id: string;
  name: string;
  class_type: string;
  class_date: string;
  class_time: string;
  max_spots: number;
  created_at: string;
}

interface Booking {
  id: string;
  user_id: string;
  created_at: string;
  /** Solo reservas: true vino · false no vino · null sin marcar */
  attended?: Attendance;
  /** Solo cola: entró por una plantilla con prioridad (estrella) */
  priority?: boolean;
  profiles?: {
    username: string | null;
    full_name: string | null;
    email: string;
    avatar_url: string | null;
  } | null;
}

type PlannedMember = { user_id: string; profiles: Booking['profiles'] };

interface DetailCache {
  planned?: PlannedMember[];
  classData: ClassDetail;
  bookings: Booking[];
  waitlist: Booking[];
  cancellations: ClassCancellation[];
  slotOrder: string[];
}

/** Día de la semana de la clase, como booking_templates: 0 = domingo */
const dayOfWeekOf = (classDate: string) => new Date(`${classDate}T00:00:00`).getDay();

export default function AdminClassDetailScreen({ navigation, route }: Props) {
  const isVerifiedAdmin = useRequireAdmin(navigation);
  const insets = useSafeAreaInsets();
  const { classId } = route.params;
  // Lo último que se vio de esta clase sale al instante; la red lo refresca detrás.
  const cacheKey = `admin-class:${classId}`;
  const cachedDetail = getCached<DetailCache>(cacheKey);
  const [classData, setClassData] = useState<ClassDetail | null>(cachedDetail?.classData ?? null);
  const [bookings, setBookings] = useState<Booking[]>(cachedDetail?.bookings ?? []);
  // Misma forma que Booking: el orden de la cola es created_at.
  const [waitlist, setWaitlist] = useState<Booking[]>(cachedDetail?.waitlist ?? []);
  const [cancellations, setCancellations] = useState<ClassCancellation[]>(cachedDetail?.cancellations ?? []);
  // Orden fijo de la espera de este horario (ids en orden)
  const [slotOrder, setSlotOrder] = useState<string[]>(cachedDetail?.slotOrder ?? []);
  // Socios de plantilla que irán pero aún no tienen reserva (clase a más de 14 días)
  const [planned, setPlanned] = useState<PlannedMember[]>(cachedDetail?.planned ?? []);
  const [loading, setLoading] = useState(!cachedDetail);
  const hasDataRef = useRef(!!cachedDetail);
  const [scheduleModalVisible, setScheduleModalVisible] = useState(false);
  const [scheduleMode, setScheduleMode] = useState<'forever' | 'until'>('forever');
  const [scheduleEndDateStr, setScheduleEndDateStr] = useState('');
  const [cancelingSchedule, setCancelingSchedule] = useState(false);
  const scheduleSheetTranslateY = useSharedValue(0);
  const endDateInputRef = useRef<TextInput>(null);

  useEffect(() => {
    const show = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      (e: KeyboardEvent) => { scheduleSheetTranslateY.value = withTiming(-e.endCoordinates.height, { duration: 250 }); }
    );
    const hide = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => { scheduleSheetTranslateY.value = withTiming(0, { duration: 250 }); }
    );
    return () => { show.remove(); hide.remove(); };
  }, []);

  const scheduleSheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: scheduleSheetTranslateY.value }],
  }));

  useEffect(() => {
    loadClassData();
  }, [classId]);

  // Al volver (al abrir ya carga el efecto de arriba), tras la animación
  useRefreshOnReturn(navigation, () => loadClassData());
  // Lista de apuntados y bajas: no se pinta mientras la pantalla entra
  const transitionDone = useTransitionDone(navigation);

  /** Subir, bajar o poner primero en la cola (admin_waitlist_move). */
  async function moveInWaitlist(entryId: string, action: 'up' | 'down' | 'first') {
    const { data, error } = await supabase.rpc('admin_waitlist_move', { p_id: entryId, p_action: action });
    if (error || data !== 'ok') Alert.alert('Error', 'No se pudo mover.');
    loadClassData();
  }

  function removeFromWaitlist(entry: Booking) {
    Alert.alert('¿Quitar de la espera?', entry.profiles ? getDisplayName(entry.profiles) : '', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Quitar', style: 'destructive', onPress: async () => {
          const { error } = await supabase.from('class_waitlist').delete().eq('id', entry.id);
          if (error) Alert.alert('Error', 'No se pudo quitar.');
          loadClassData();
        },
      },
    ]);
  }

  async function loadClassData() {
    try {
      // Ruedecita solo si no hay nada que enseñar todavía
      if (!hasDataRef.current) setLoading(true);

      // Primera tanda, en paralelo: la clase, sus reservas y su cola. La
      // política de class_waitlist deja al admin verla entera.
      const [classRes, bookingsRes, waitlistRes] = await Promise.all([
        supabase.from('classes').select('*').eq('id', classId).single(),
        supabase.from('bookings').select('id, user_id, created_at, attended').eq('class_id', classId).order('created_at', { ascending: true }),
        // Por puesto (queue_at), que el admin puede cambiar; created_at es "en espera desde"
        supabase.from('class_waitlist').select('id, user_id, created_at, priority').eq('class_id', classId)
          .order('queue_at', { ascending: true }).order('created_at', { ascending: true }),
      ]);
      if (classRes.error) throw classRes.error;
      if (bookingsRes.error) throw bookingsRes.error;
      const classInfo = classRes.data;
      const bookingsData = bookingsRes.data || [];
      const waitlistData = waitlistRes.data || [];

      // Segunda tanda, en paralelo: los perfiles de reservas y espera juntos
      // (misma tabla, un solo viaje) y las bajas.
      const userIds = [
        ...bookingsData.map((b: any) => b.user_id),
        ...waitlistData.map((w: any) => w.user_id),
      ].filter(Boolean);
      const [profilesRes, bajas, slotRes, projection] = await Promise.all([
        userIds.length > 0
          ? supabase.from('profiles').select('id, username, full_name, email, avatar_url').in('id', userIds)
          : Promise.resolve({ data: [] as any[] }),
        loadCancellations([classInfo], { [classInfo.id]: bookingsData.map((b: any) => b.user_id) }),
        supabase.from('waitlist_slot_order').select('user_id')
          .eq('day_of_week', dayOfWeekOf(classInfo.class_date)).eq('class_time', classInfo.class_time)
          .eq('class_type', classInfo.class_type).order('position'),
        loadTemplateProjection([classInfo]).catch(() => ({} as Record<string, string[]>)),
      ]);
      const classSlotOrder = (slotRes.data || []).map((r: any) => r.user_id as string);
      const profilesMap: Record<string, { username: string | null; full_name: string | null; email: string; avatar_url: string | null }> = {};
      (profilesRes.data || []).forEach((p: any) => { profilesMap[p.id] = p; });
      const plannedIds = projection[classInfo.id] || [];
      if (plannedIds.length > 0) {
        const { data: plannedProfiles } = await supabase.from('profiles')
          .select('id, username, full_name, email, avatar_url').in('id', plannedIds);
        (plannedProfiles || []).forEach((p: any) => { profilesMap[p.id] = p; });
      }
      const formattedPlanned: PlannedMember[] = plannedIds
        .map((id) => ({ user_id: id, profiles: profilesMap[id] || null }))
        .sort((a, b) => (a.profiles ? getDisplayName(a.profiles) : '').localeCompare(b.profiles ? getDisplayName(b.profiles) : ''));

      const formattedBookings = bookingsData.map((booking: any) => ({
        id: booking.id,
        user_id: booking.user_id,
        created_at: booking.created_at,
        attended: booking.attended ?? null,
        profiles: profilesMap[booking.user_id] || null,
      }));
      const formattedWaitlist = waitlistData.map((w: any) => ({
        id: w.id,
        user_id: w.user_id,
        created_at: w.created_at,
        priority: w.priority === true,
        profiles: profilesMap[w.user_id] || null,
      }));
      const classCancellations = bajas[classInfo.id] || [];

      setClassData(classInfo);
      setBookings(formattedBookings);
      setWaitlist(formattedWaitlist);
      setCancellations(classCancellations);
      setSlotOrder(classSlotOrder);
      setPlanned(formattedPlanned);
      hasDataRef.current = true;
      setCached<DetailCache>(cacheKey, {
        classData: classInfo,
        bookings: formattedBookings,
        waitlist: formattedWaitlist,
        cancellations: classCancellations,
        slotOrder: classSlotOrder,
        planned: formattedPlanned,
      });
    } catch (error: any) {
      console.error('Error loading class data:', error);
      // Con la clase ya en pantalla no se interrumpe con un aviso
      if (!hasDataRef.current) Alert.alert('Error', 'No se pudo cargar la información de la clase');
    } finally {
      setLoading(false);
    }
  }

  // Asistencia: se marca al momento en pantalla y, si falla, se deshace.
  async function handleAttendance(booking: Booking, pressed: boolean) {
    const previous = booking.attended ?? null;
    const next = nextAttendance(previous, pressed);
    const apply = (value: Attendance) =>
      setBookings(list => list.map(b => (b.id === booking.id ? { ...b, attended: value } : b)));
    apply(next);
    try {
      const result = await setAttendance(booking.id, next);
      if (result !== 'ok') throw new Error(result);
    } catch (error) {
      console.error('Error marcando asistencia:', error);
      apply(previous);
      Alert.alert('Error', 'No se pudo guardar.');
    }
  }

  async function handleCancelClass() {
    Alert.alert(
      'Cancelar clase',
      '¿Solo esta clase o también este horario en las próximas semanas?',
      [
        { text: 'Cerrar', style: 'cancel' },
        {
          text: 'Solo esta clase',
          style: 'destructive',
          onPress: () => {
            Alert.alert(
              'Confirmar',
              `¿Cancelar esta clase?\n\n${bookings.length} usuarios afectados. No se puede deshacer.`,
              [
                { text: 'No', style: 'cancel' },
                { text: 'Sí, cancelar', style: 'destructive', onPress: confirmCancelClass },
              ]
            );
          },
        },
        {
          text: 'Este horario (recurrente)',
          onPress: () => {
            setScheduleMode('forever');
            setScheduleEndDateStr('');
            setScheduleModalVisible(true);
          },
        },
      ]
    );
  }

  function getMatchingWeekdayClasses(endDateIso?: string) {
    if (!classData) return Promise.resolve<{ id: string; class_date: string }[]>([]);

    let query = supabase
      .from('classes')
      .select('id, class_date')
      .eq('class_type', classData.class_type)
      .eq('class_time', classData.class_time)
      .gte('class_date', classData.class_date);

    if (endDateIso) {
      query = query.lte('class_date', endDateIso);
    }

    const targetWeekday = new Date(classData.class_date + 'T00:00:00').getDay();

    return query.then(({ data, error }) => {
      if (error) throw error;
      return (data || []).filter(
        (c) => new Date(c.class_date + 'T00:00:00').getDay() === targetWeekday
      );
    });
  }

  async function handleConfirmCancelSchedule() {
    if (!classData) return;

    let endDateIso: string | undefined;
    if (scheduleMode === 'until') {
      const parts = scheduleEndDateStr.split('/');
      if (parts.length !== 3 || parts.some((p) => !p)) {
        Alert.alert('Fecha inválida', 'Usa el formato DD/MM/AAAA');
        return;
      }
      const [d, m, y] = parts.map(Number);
      const endDate = new Date(y, m - 1, d);
      if (isNaN(endDate.getTime()) || endDate < new Date(classData.class_date + 'T00:00:00')) {
        Alert.alert('Fecha inválida', 'La fecha de fin debe ser posterior a la fecha de esta clase');
        return;
      }
      endDateIso = `${y}-${m.toString().padStart(2, '0')}-${d.toString().padStart(2, '0')}`;
    }

    try {
      setCancelingSchedule(true);
      const matchingClasses = await getMatchingWeekdayClasses(endDateIso);

      if (matchingClasses.length === 0) {
        Alert.alert('Sin clases', 'No hay clases futuras que coincidan con este horario.');
        return;
      }

      const classIds = matchingClasses.map((c) => c.id);

      const { data: bookingsData, error: bookingsFetchError } = await supabase
        .from('bookings')
        .select('user_id')
        .in('class_id', classIds);
      if (bookingsFetchError) throw bookingsFetchError;

      const affectedUserIds = Array.from(
        new Set((bookingsData || []).map((b) => b.user_id).filter((id): id is string => !!id))
      );

      setScheduleModalVisible(false);

      const periodText = scheduleMode === 'forever'
        ? 'para siempre'
        : `hasta el ${scheduleEndDateStr}`;

      Alert.alert(
        'Confirmar cancelación',
        `Se cancelarán ${classIds.length} clase${classIds.length > 1 ? 's' : ''} de ${classData.class_type} (${periodText}).\n\n${affectedUserIds.length} usuario${affectedUserIds.length !== 1 ? 's' : ''} afectado${affectedUserIds.length !== 1 ? 's' : ''}. No se puede deshacer.`,
        [
          { text: 'No', style: 'cancel', onPress: () => setCancelingSchedule(false) },
          {
            text: 'Sí, cancelar',
            style: 'destructive',
            onPress: () => executeCancelSchedule(classIds, affectedUserIds, periodText),
          },
        ]
      );
    } catch (error: any) {
      console.error('Error preparing schedule cancellation:', error);
      Alert.alert('Error', error.message || 'No se pudo procesar la cancelación');
      setCancelingSchedule(false);
    }
  }

  async function executeCancelSchedule(classIds: string[], affectedUserIds: string[], periodText: string) {
    try {
      const { error: bookingsError } = await supabase.from('bookings').delete().in('class_id', classIds);
      if (bookingsError) throw bookingsError;

      const { error: classesError } = await supabase.from('classes').delete().in('id', classIds);
      if (classesError) throw classesError;

      if (affectedUserIds.length > 0 && classData) {
        const dayName = new Date(classData.class_date + 'T00:00:00').toLocaleDateString('es-ES', { weekday: 'long' });
        await createNotificationsForUsers(affectedUserIds, {
          type: 'recurring_class_cancelled',
          title: 'Horario cancelado',
          message: `Se cancela ${classData.class_type} de los ${dayName} a las ${classData.class_time.slice(0, 5)} ${periodText}. Tus reservas en ese horario se han borrado.`,
        });
      }

      const user = await getCurrentUser();
      if (user) {
        await supabase.from('admin_actions').insert({
          admin_id: user.id,
          action_type: 'cancel_recurring_class',
          target_type: 'class',
          details: {
            class_type: classData?.class_type,
            class_time: classData?.class_time,
            period: periodText,
            deleted_count: classIds.length,
            notifications_sent: affectedUserIds.length,
          },
        });
      }

      Alert.alert('¡Listo!', `${classIds.length} clase${classIds.length > 1 ? 's' : ''} cancelada${classIds.length > 1 ? 's' : ''} correctamente`, [
        { text: 'OK', onPress: () => navigation.navigate('AdminClasses') },
      ]);
    } catch (error: any) {
      console.error('Error canceling recurring schedule:', error);
      Alert.alert('Error', error.message || 'No se pudo cancelar el horario');
    } finally {
      setCancelingSchedule(false);
    }
  }

  async function confirmCancelClass() {
    try {
      setLoading(true);

      const affectedUserIds = bookings
        .map(b => b.user_id)
        .filter((id): id is string => id !== null);

      const { error: bookingsError } = await supabase
        .from('bookings')
        .delete()
        .eq('class_id', classId);

      if (bookingsError) throw bookingsError;

      const { error: classError } = await supabase
        .from('classes')
        .delete()
        .eq('id', classId);

      if (classError) throw classError;

      if (affectedUserIds.length > 0 && classData) {
        const date = new Date(classData.class_date + 'T00:00:00');
        const formattedDate = date.toLocaleDateString('es-ES', {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
        });

        await createNotificationsForUsers(affectedUserIds, {
          type: 'class_cancelled',
          title: 'Clase cancelada',
          message: `La clase de ${classData.class_type} del ${formattedDate} a las ${classData.class_time.slice(0, 5)} ha sido cancelada.`,
          classId: classId,
        });
      }

      const user = await getCurrentUser();
      if (user) {
        await supabase.from('admin_actions').insert({
          admin_id: user.id,
          action_type: 'cancel_class',
          target_type: 'class',
          target_id: classId,
          details: {
            class_type: classData?.class_type,
            class_date: classData?.class_date,
            class_time: classData?.class_time,
            affected_users: bookings.length,
            notifications_sent: affectedUserIds.length,
          },
        });
      }

      Alert.alert('¡Listo!', 'Clase cancelada correctamente', [
        {
          text: 'OK',
          onPress: () => navigation.navigate('AdminClasses'),
        },
      ]);
    } catch (error: any) {
      console.error('Error canceling class:', error);
      Alert.alert('Error', error.message || 'No se pudo cancelar la clase');
      setLoading(false);
    }
  }

  if (!isVerifiedAdmin) return <View style={{ flex: 1, backgroundColor: Colors.background }} />;

  if (loading || !transitionDone) {
    return (
      <View style={{ flex: 1, backgroundColor: Colors.background }}>
        <View style={{ flex: 1, alignSelf: 'center', width: '100%', maxWidth: MAX_CONTENT_WIDTH }}>
          {/* Subtítulo en blanco: reserva la línea del tipo de clase y la
              cabecera no crece al cargar */}
          <ScreenHeader
            title="Detalle de Clase"
            subtitle=" "
            onBack={() => navigation.goBack()}
            topInset={insets.top}
          />
          {/* Ficha y asistentes en sombreado */}
          <SkeletonGroup>
            <View style={{
              margin: scale(20), padding: scale(20), backgroundColor: Colors.card,
              borderRadius: Radius.lg, borderWidth: 1, borderColor: Colors.cardBorder,
            }}>
              {[0, 1, 2, 3].map(i => (
                <View key={i} style={{
                  flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
                  paddingVertical: scale(12),
                  borderBottomWidth: i < 3 ? 1 : 0, borderBottomColor: Colors.border,
                }}>
                  <Bone width={scale(70)} height={moderateScale(14)} />
                  <Bone width={scale(130)} height={moderateScale(15)} />
                </View>
              ))}
              <Bone height={scale(8)} radius={Radius.full} style={{ marginTop: scale(16) }} />
            </View>
            <View style={{ marginHorizontal: scale(20) }}>
              <Bone width={scale(120)} height={moderateScale(16)} style={{ marginBottom: scale(12) }} />
              {[0, 1, 2].map(i => (
                <View key={i} style={{
                  flexDirection: 'row', alignItems: 'center', padding: scale(16),
                  backgroundColor: Colors.card, borderRadius: Radius.md,
                  borderWidth: 1, borderColor: Colors.cardBorder, marginBottom: scale(8),
                }}>
                  <Bone width={scale(36)} height={scale(36)} radius={scale(18)} />
                  <View style={{ flex: 1, marginLeft: scale(10), gap: scale(6) }}>
                    <Bone width="50%" height={moderateScale(15)} />
                    <Bone width="65%" height={moderateScale(13)} />
                    <Bone width="35%" height={moderateScale(12)} />
                  </View>
                </View>
              ))}
            </View>
          </SkeletonGroup>
        </View>
      </View>
    );
  }

  if (!classData) {
    return (
      <View style={{ flex: 1, backgroundColor: Colors.background }}>
        <View style={{ flex: 1, alignSelf: 'center', width: '100%', maxWidth: MAX_CONTENT_WIDTH }}>
          <ScreenHeader
            title="Detalle de Clase"
            onBack={() => navigation.goBack()}
            topInset={insets.top}
          />
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: scale(20) }}>
            <Text style={{ fontSize: moderateScale(16), color: Colors.textSecondary, textAlign: 'center' }}>
              No se encontró la clase
            </Text>
          </View>
        </View>
      </View>
    );
  }

  const date = new Date(classData.class_date + 'T00:00:00');
  const expected = bookings.length + planned.length;
  const occupancyPercentage = Math.min(100, Math.round((expected / classData.max_spots) * 100));
  // Desde que empieza la clase se puede marcar quién vino
  const started = classHasStarted(classData.class_date, classData.class_time);

  const getOccupancyColor = () => {
    if (occupancyPercentage >= 100) return Colors.danger;
    if (occupancyPercentage >= 80) return Colors.warning;
    return Colors.success;
  };

  return (
    <View style={{ flex: 1, backgroundColor: Colors.background }}>
      <View style={{ flex: 1, alignSelf: 'center', width: '100%', maxWidth: MAX_CONTENT_WIDTH }}>
        <ScreenHeader
          title="Detalle de Clase"
          subtitle={classData.class_type}
          onBack={() => navigation.goBack()}
          topInset={insets.top}
        />

        <ScrollView
          style={{ flex: 1 }}
          keyboardShouldPersistTaps="handled"
        >
          {/* Info principal */}
          <Animated.View
            entering={FadeInDown.duration(350).delay(40).springify()}
            style={{
              margin: scale(20),
              padding: scale(20),
              backgroundColor: Colors.card,
              borderRadius: Radius.lg,
              borderWidth: 1, borderColor: Colors.cardBorder,
            }}
          >
            <View style={{
              flexDirection: 'row', justifyContent: 'space-between',
              alignItems: 'center', paddingVertical: scale(12),
              borderBottomWidth: 1, borderBottomColor: Colors.border,
            }}>
              <Text style={{ fontSize: moderateScale(14), color: Colors.textSecondary, fontWeight: '600' }}>
                Tipo
              </Text>
              <Text style={{ fontSize: moderateScale(15), color: Colors.textPrimary, fontWeight: '600', textAlign: 'right', flex: 1, marginLeft: scale(12) }}>
                {classData.class_type}
              </Text>
            </View>

            <View style={{
              flexDirection: 'row', justifyContent: 'space-between',
              alignItems: 'center', paddingVertical: scale(12),
              borderBottomWidth: 1, borderBottomColor: Colors.border,
            }}>
              <Text style={{ fontSize: moderateScale(14), color: Colors.textSecondary, fontWeight: '600' }}>
                Fecha
              </Text>
              <Text style={{ fontSize: moderateScale(15), color: Colors.textPrimary, fontWeight: '600', textAlign: 'right', flex: 1, marginLeft: scale(12) }}>
                {date.toLocaleDateString('es-ES', {
                  weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
                })}
              </Text>
            </View>

            <View style={{
              flexDirection: 'row', justifyContent: 'space-between',
              alignItems: 'center', paddingVertical: scale(12),
              borderBottomWidth: 1, borderBottomColor: Colors.border,
            }}>
              <Text style={{ fontSize: moderateScale(14), color: Colors.textSecondary, fontWeight: '600' }}>
                Hora
              </Text>
              <Text style={{ fontSize: moderateScale(15), color: Colors.textPrimary, fontWeight: '600', textAlign: 'right', flex: 1, marginLeft: scale(12) }}>
                {classData.class_time.slice(0, 5)}
              </Text>
            </View>

            <View style={{
              flexDirection: 'row', justifyContent: 'space-between',
              alignItems: 'center', paddingVertical: scale(12),
            }}>
              <Text style={{ fontSize: moderateScale(14), color: Colors.textSecondary, fontWeight: '600' }}>
                Capacidad
              </Text>
              <Text style={{ fontSize: moderateScale(15), color: Colors.textPrimary, fontWeight: '600', textAlign: 'right', flex: 1, marginLeft: scale(12) }}>
                {expected} / {classData.max_spots} plazas
              </Text>
            </View>

            {/* Barra de ocupación */}
            <View style={{
              marginTop: scale(16), height: scale(8),
              backgroundColor: Colors.cardBorder,
              borderRadius: Radius.full, overflow: 'hidden',
            }}>
              <View style={{
                width: `${occupancyPercentage}%`,
                height: '100%',
                backgroundColor: getOccupancyColor(),
                borderRadius: Radius.full,
              }} />
            </View>
          </Animated.View>

          {/* Asistentes */}
          <Animated.View
            entering={FadeInDown.duration(350).delay(70).springify()}
            style={{ marginHorizontal: scale(20), marginBottom: scale(20) }}
          >
            <Text style={{ fontSize: moderateScale(16), fontWeight: '700', color: Colors.textPrimary, marginBottom: started && bookings.length > 0 ? scale(4) : scale(12) }}>
              Asistentes ({bookings.length})
            </Text>
            {started && bookings.length > 0 && (
              <Text style={{ fontSize: moderateScale(12), color: Colors.textMuted, marginBottom: scale(12) }}>
                Marca ✗ a quien no vino: le llega un aviso.
              </Text>
            )}

            {bookings.length === 0 ? (
              <View style={{ padding: planned.length > 0 ? scale(12) : scale(40), alignItems: 'center' }}>
                <Text style={{ fontSize: moderateScale(14), color: Colors.textMuted, textAlign: 'center' }}>
                  No hay reservas para esta clase
                </Text>
              </View>
            ) : (
              bookings.map((booking, index) => (
                <Animated.View
                  key={booking.id}
                  entering={rowEntering(index, 160, 50)}
                  style={{
                    flexDirection: 'row', alignItems: 'center', padding: scale(16),
                    backgroundColor: Colors.card,
                    borderRadius: Radius.md,
                    borderWidth: 1, borderColor: Colors.cardBorder,
                    marginBottom: scale(8),
                  }}
                >
                  <Avatar
                    uri={booking.profiles?.avatar_url || null}
                    size={scale(36)}
                    name={booking.profiles ? getDisplayName(booking.profiles) : null}
                  />
                  <View style={{ flex: 1, marginLeft: scale(10) }}>
                    <Text style={{ fontSize: moderateScale(15), fontWeight: '600', color: Colors.textPrimary, marginBottom: scale(4) }} numberOfLines={1}>
                      {booking.profiles ? getDisplayName(booking.profiles) : 'Sin nombre'}
                    </Text>
                    <Text style={{ fontSize: moderateScale(13), color: Colors.textSecondary, marginBottom: scale(4) }} numberOfLines={1}>
                      {booking.profiles?.email || 'Sin email'}
                    </Text>
                    <Text style={{ fontSize: moderateScale(12), color: Colors.textMuted }}>
                      Reservado: {new Date(booking.created_at).toLocaleDateString('es-ES', {
                        day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
                      })}
                    </Text>
                  </View>
                  {started && (
                    <View style={{ marginLeft: scale(8) }}>
                      <AttendanceButton active={booking.attended === false} onPress={() => handleAttendance(booking, false)} />
                    </View>
                  )}
                </Animated.View>
              ))
            )}
          </Animated.View>

          {/* Previstos por plantilla: aún sin reserva, se reservan solos */}
          {planned.length > 0 && (
            <Animated.View
              entering={FadeInDown.duration(350).delay(85).springify()}
              style={{ marginHorizontal: scale(20), marginBottom: scale(20) }}
            >
              <Text style={{ fontSize: moderateScale(16), fontWeight: '700', color: Colors.textPrimary, marginBottom: scale(4) }}>
                Por plantilla ({planned.length})
              </Text>
              <Text style={{ fontSize: moderateScale(12), color: Colors.textMuted, marginBottom: scale(12) }}>
                Se reservan solos {TEMPLATE_NIGHTLY_HORIZON_DAYS} días antes.
              </Text>
              {planned.map((p, index) => (
                <Animated.View
                  key={p.user_id}
                  entering={rowEntering(index, 180, 50)}
                  style={{
                    flexDirection: 'row', alignItems: 'center', padding: scale(12),
                    backgroundColor: Colors.card,
                    borderRadius: Radius.md,
                    borderWidth: 1, borderColor: Colors.cardBorder, borderStyle: 'dashed',
                    marginBottom: scale(8), opacity: 0.75,
                  }}
                >
                  <Avatar
                    uri={p.profiles?.avatar_url || null}
                    size={scale(32)}
                    name={p.profiles ? getDisplayName(p.profiles) : null}
                  />
                  <Text style={{ flex: 1, marginLeft: scale(10), fontSize: moderateScale(15), fontWeight: '600', color: Colors.textPrimary }} numberOfLines={1}>
                    {p.profiles ? getDisplayName(p.profiles) : 'Sin nombre'}
                  </Text>
                </Animated.View>
              ))}
            </Animated.View>
          )}

          {/* Orden fijo de la espera de este horario, para todas las semanas */}
          {new Date(`${classData.class_date}T${classData.class_time}`) > new Date() && (
            <Pressable
              onPress={() => navigation.navigate('AdminWaitlistOrder', {
                dayOfWeek: dayOfWeekOf(classData.class_date),
                classTime: classData.class_time,
                classType: classData.class_type,
              })}
              style={{ marginHorizontal: scale(20), marginBottom: scale(16) }}
            >
              <View style={{
                flexDirection: 'row', alignItems: 'center', gap: scale(10),
                paddingHorizontal: scale(14), paddingVertical: scale(12),
                backgroundColor: Colors.card, borderRadius: Radius.md, borderWidth: 1, borderColor: Colors.cardBorder,
              }}>
                <LockIcon size={scale(16)} color="#A78BFA" />
                <Text style={{ flex: 1, fontSize: moderateScale(14), fontWeight: '600', color: Colors.textPrimary }}>
                  Orden fijo de espera
                </Text>
                {slotOrder.length > 0 && (
                  <Text style={{ fontSize: moderateScale(13), fontWeight: '700', color: '#A78BFA' }}>{slotOrder.length}</Text>
                )}
                <ChevronRightIcon size={scale(16)} color={Colors.textMuted} />
              </View>
            </Pressable>
          )}

          {/* Lista de espera — si hay alguien o si la clase está llena y aún
              no ha empezado (para poder apuntar a alguien a mano). */}
          {(waitlist.length > 0 || (bookings.length >= classData.max_spots
            && new Date(`${classData.class_date}T${classData.class_time}`) > new Date())) && (
            <Animated.View
              entering={FadeInDown.duration(350).delay(100).springify()}
              style={{ marginHorizontal: scale(20), marginBottom: scale(20) }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: scale(4) }}>
                <Text style={{ flex: 1, fontSize: moderateScale(16), fontWeight: '700', color: Colors.textPrimary }}>
                  Lista de espera ({waitlist.length})
                </Text>
                <Pressable
                  onPress={() => navigation.navigate('AdminClassPreBook', { classId, mode: 'waitlist' })}
                  hitSlop={8}
                  style={{ paddingHorizontal: scale(12), paddingVertical: scale(6), borderRadius: scale(14), backgroundColor: '#8B5CF61F' }}
                >
                  <Text style={{ fontSize: moderateScale(13), fontWeight: '700', color: '#A78BFA' }}>+ Añadir</Text>
                </Pressable>
              </View>
              <Text style={{ fontSize: moderateScale(12), color: Colors.textMuted, marginBottom: scale(12) }}>
                Si alguien cancela, entra el primero.
              </Text>

              {waitlist.map((entrada, index) => (
                <Animated.View
                  key={entrada.id}
                  entering={rowEntering(index, 220, 50)}
                  style={{
                    flexDirection: 'row', alignItems: 'center', padding: scale(16),
                    backgroundColor: Colors.card,
                    borderRadius: Radius.md,
                    borderWidth: 1, borderColor: '#8B5CF640',
                    marginBottom: scale(8),
                  }}
                >
                  <View style={{
                    width: scale(24), height: scale(24), borderRadius: scale(12),
                    backgroundColor: '#8B5CF61F',
                    alignItems: 'center', justifyContent: 'center',
                    marginRight: scale(10),
                  }}>
                    <Text style={{ fontSize: moderateScale(12), fontWeight: '800', color: '#8B5CF6' }}>
                      {index + 1}
                    </Text>
                  </View>
                  <Avatar
                    uri={entrada.profiles?.avatar_url || null}
                    size={scale(36)}
                    name={entrada.profiles ? getDisplayName(entrada.profiles) : null}
                  />
                  <View style={{ flex: 1, marginLeft: scale(10) }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: scale(6), marginBottom: scale(4) }}>
                      {slotOrder.includes(entrada.user_id) && <LockIcon size={scale(14)} color="#A78BFA" />}
                      {entrada.priority && <StarIcon size={scale(14)} color="#FBBF24" filled strokeWidth={1.5} />}
                      <Text style={{ flexShrink: 1, fontSize: moderateScale(15), fontWeight: '600', color: Colors.textPrimary }} numberOfLines={1}>
                        {entrada.profiles ? getDisplayName(entrada.profiles) : 'Sin nombre'}
                      </Text>
                    </View>
                    <Text style={{ fontSize: moderateScale(13), color: Colors.textSecondary, marginBottom: scale(4) }}>
                      {entrada.profiles?.email || 'Sin email'}
                    </Text>
                    <Text style={{ fontSize: moderateScale(12), color: Colors.textMuted }}>
                      En espera desde: {new Date(entrada.created_at).toLocaleDateString('es-ES', {
                        day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
                      })}
                    </Text>
                    <View style={{ flexDirection: 'row', gap: scale(16), marginTop: scale(8) }}>
                      {index > 0 && (
                        <Pressable onPress={() => moveInWaitlist(entrada.id, 'first')} hitSlop={8}>
                          <Text style={{ fontSize: moderateScale(13), fontWeight: '700', color: '#A78BFA' }}>Primero</Text>
                        </Pressable>
                      )}
                      <Pressable onPress={() => removeFromWaitlist(entrada)} hitSlop={8}>
                        <Text style={{ fontSize: moderateScale(13), fontWeight: '700', color: Colors.danger }}>Quitar</Text>
                      </Pressable>
                    </View>
                  </View>
                  {/* Subir / bajar un puesto */}
                  <View style={{ marginLeft: scale(8), gap: scale(6) }}>
                    <Pressable
                      onPress={() => moveInWaitlist(entrada.id, 'up')}
                      disabled={index === 0}
                      hitSlop={6}
                      style={{ padding: scale(6), borderRadius: Radius.sm, backgroundColor: Colors.inputBg, opacity: index === 0 ? 0.3 : 1 }}
                    >
                      <View style={{ transform: [{ rotate: '90deg' }] }}>
                        <ChevronLeftIcon size={scale(16)} color={Colors.textPrimary} />
                      </View>
                    </Pressable>
                    <Pressable
                      onPress={() => moveInWaitlist(entrada.id, 'down')}
                      disabled={index === waitlist.length - 1}
                      hitSlop={6}
                      style={{ padding: scale(6), borderRadius: Radius.sm, backgroundColor: Colors.inputBg, opacity: index === waitlist.length - 1 ? 0.3 : 1 }}
                    >
                      <View style={{ transform: [{ rotate: '-90deg' }] }}>
                        <ChevronLeftIcon size={scale(16)} color={Colors.textPrimary} />
                      </View>
                    </Pressable>
                  </View>
                </Animated.View>
              ))}
            </Animated.View>
          )}

          {/* Bajas: quién se borró, cuándo y quién ocupó la plaza */}
          {cancellations.length > 0 && (
            <View style={{ marginHorizontal: scale(20), marginBottom: scale(20) }}>
              <Text style={{ fontSize: moderateScale(16), fontWeight: '700', color: Colors.textPrimary, marginBottom: scale(4) }}>
                Bajas y cambios ({cancellations.length})
              </Text>
              <Text style={{ fontSize: moderateScale(12), color: Colors.textMuted, marginBottom: scale(12) }}>
                Bajas y cambios de esta clase.
              </Text>
              <View style={{
                padding: scale(16), paddingBottom: scale(6),
                backgroundColor: Colors.card, borderRadius: Radius.md,
                borderWidth: 1, borderColor: Colors.cardBorder,
              }}>
                <CancellationList items={cancellations} divider={false} showHeader={false} />
              </View>
            </View>
          )}

          <View style={{ height: scale(120) }} />
        </ScrollView>

        {/* Botones de acción */}
        <Animated.View
          entering={FadeInDown.duration(400).delay(90).springify()}
          style={{
            padding: scale(20),
            paddingBottom: insets.bottom + scale(20),
            backgroundColor: Colors.background,
            borderTopWidth: 1, borderTopColor: Colors.border,
            gap: scale(12),
          }}
        >
          <SpringPressable
            onPress={() => {
              const nav = navigation as any;
              nav.navigate('AdminClassPreBook', { classId });
            }}
            style={{
              paddingVertical: scale(14),
              paddingHorizontal: scale(20),
              backgroundColor: '#8B5CF6',
              borderRadius: Radius.md,
              alignItems: 'center',
              flexDirection: 'row',
              justifyContent: 'center',
              gap: scale(8),
            }}
          >
            <View style={{ alignItems: 'center', justifyContent: 'center' }}>
              <UsersIcon size={scale(16)} color="#fff" strokeWidth={2} />
            </View>
            <Text style={{ fontSize: moderateScale(16), fontWeight: '600', color: '#fff' }}>
              Pre-reservar Usuarios
            </Text>
          </SpringPressable>

          <View style={{ flexDirection: 'row', gap: scale(12) }}>
            <SpringPressable
              onPress={() => navigation.navigate('AdminEditClass', { classId })}
              style={{
                flex: 1, padding: scale(16),
                backgroundColor: Colors.blue500,
                borderRadius: Radius.md,
                alignItems: 'center', flexDirection: 'row', justifyContent: 'center',
                gap: scale(6),
              }}
            >
              <View style={{ alignItems: 'center', justifyContent: 'center' }}>
                <EditIcon size={scale(15)} color="#fff" strokeWidth={2} />
              </View>
              <Text style={{ fontSize: moderateScale(16), fontWeight: '700', color: '#fff' }}>
                Editar clase
              </Text>
            </SpringPressable>

            <SpringPressable
              onPress={handleCancelClass}
              style={{
                flex: 1, padding: scale(16),
                backgroundColor: Colors.dangerLight,
                borderRadius: Radius.md,
                borderWidth: 1, borderColor: 'rgba(239,68,68,0.3)',
                alignItems: 'center', flexDirection: 'row', justifyContent: 'center',
                gap: scale(6),
              }}
            >
              <View style={{ alignItems: 'center', justifyContent: 'center' }}>
                <TrashIcon size={scale(15)} color={Colors.danger} strokeWidth={2} />
              </View>
              <Text style={{ fontSize: moderateScale(16), fontWeight: '700', color: Colors.danger }}>
                Cancelar clase
              </Text>
            </SpringPressable>
          </View>
        </Animated.View>
      </View>

      {/* Modal: cancelar horario recurrente */}
      <Modal
        transparent
        visible={scheduleModalVisible}
        animationType="slide"
        onRequestClose={() => setScheduleModalVisible(false)}
      >
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' }}>
          <TouchableOpacity
            style={{ flex: 1 }}
            activeOpacity={1}
            onPress={() => setScheduleModalVisible(false)}
          />
          <Animated.View style={[scheduleSheetStyle, {
            backgroundColor: '#0d1929',
            borderTopLeftRadius: Radius.xl,
            borderTopRightRadius: Radius.xl,
            padding: scale(20),
            paddingBottom: insets.bottom + scale(20),
            borderWidth: 1,
            borderColor: Colors.cardBorder,
          }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: scale(4) }}>
              <RefreshIcon size={scale(18)} color={Colors.blue500} strokeWidth={2} />
              <Text style={{ fontSize: moderateScale(17), fontWeight: '700', color: Colors.textPrimary, marginLeft: scale(8) }}>
                Cancelar horario recurrente
              </Text>
            </View>
            {classData && (
              <Text style={{ fontSize: moderateScale(13), color: Colors.textMuted, marginBottom: scale(20) }}>
                {classData.class_type} — {new Date(classData.class_date + 'T00:00:00').toLocaleDateString('es-ES', { weekday: 'long' })}s a las {classData.class_time.slice(0, 5)}
              </Text>
            )}

            <TouchableOpacity
              onPress={() => setScheduleMode('forever')}
              style={{
                flexDirection: 'row', alignItems: 'center',
                padding: scale(14), borderRadius: Radius.md,
                borderWidth: 1,
                borderColor: scheduleMode === 'forever' ? Colors.blue500 : Colors.cardBorder,
                backgroundColor: scheduleMode === 'forever' ? 'rgba(59,130,246,0.1)' : Colors.card,
                marginBottom: scale(10),
              }}
            >
              <View style={{
                width: scale(18), height: scale(18), borderRadius: scale(9),
                borderWidth: 2,
                borderColor: scheduleMode === 'forever' ? Colors.blue500 : Colors.textMuted,
                alignItems: 'center', justifyContent: 'center', marginRight: scale(10),
              }}>
                {scheduleMode === 'forever' && (
                  <View style={{ width: scale(9), height: scale(9), borderRadius: scale(5), backgroundColor: Colors.blue500 }} />
                )}
              </View>
              <Text style={{ fontSize: moderateScale(14), fontWeight: '600', color: Colors.textPrimary }}>
                Para siempre
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => setScheduleMode('until')}
              style={{
                flexDirection: 'row', alignItems: 'center',
                padding: scale(14), borderRadius: Radius.md,
                borderWidth: 1,
                borderColor: scheduleMode === 'until' ? Colors.blue500 : Colors.cardBorder,
                backgroundColor: scheduleMode === 'until' ? 'rgba(59,130,246,0.1)' : Colors.card,
                marginBottom: scale(14),
              }}
            >
              <View style={{
                width: scale(18), height: scale(18), borderRadius: scale(9),
                borderWidth: 2,
                borderColor: scheduleMode === 'until' ? Colors.blue500 : Colors.textMuted,
                alignItems: 'center', justifyContent: 'center', marginRight: scale(10),
              }}>
                {scheduleMode === 'until' && (
                  <View style={{ width: scale(9), height: scale(9), borderRadius: scale(5), backgroundColor: Colors.blue500 }} />
                )}
              </View>
              <Text style={{ fontSize: moderateScale(14), fontWeight: '600', color: Colors.textPrimary }}>
                Durante un periodo
              </Text>
            </TouchableOpacity>

            {scheduleMode === 'until' && (
              <View style={{
                flexDirection: 'row', alignItems: 'center',
                padding: scale(14), marginBottom: scale(10),
                backgroundColor: Colors.card, borderRadius: Radius.md,
                borderWidth: 1, borderColor: Colors.cardBorder,
              }}>
                <CalendarIcon size={scale(16)} color={Colors.textSecondary} strokeWidth={1.5} />
                <TextInput
                  ref={endDateInputRef}
                  style={{ flex: 1, fontSize: moderateScale(14), color: Colors.textPrimary, fontWeight: '600', marginLeft: scale(8) }}
                  value={scheduleEndDateStr}
                  onChangeText={setScheduleEndDateStr}
                  placeholder="Cancelar hasta DD/MM/AAAA"
                  placeholderTextColor={Colors.placeholder}
                  keyboardType="numbers-and-punctuation"
                  returnKeyType="done"
                  onSubmitEditing={() => Keyboard.dismiss()}
                />
              </View>
            )}

            <Button
              label={cancelingSchedule ? 'Cancelando...' : 'Cancelar horario'}
              onPress={handleConfirmCancelSchedule}
              loading={cancelingSchedule}
              disabled={cancelingSchedule || (scheduleMode === 'until' && !scheduleEndDateStr)}
              fullWidth
            />
          </Animated.View>
        </View>
      </Modal>
    </View>
  );
}

/**
 * ✗ de "no vino". El fondo va en un View interior: en el propio
 * TouchableOpacity no siempre se repinta al cambiar.
 */
function AttendanceButton({ active, onPress }: { active: boolean; onPress: () => void }) {
  const size = scale(36);
  return (
    <TouchableOpacity
      onPress={onPress}
      hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
      accessibilityLabel="No vino"
      accessibilityState={{ selected: active }}
    >
      <View style={{
        width: size, height: size, borderRadius: size / 2,
        alignItems: 'center', justifyContent: 'center',
        backgroundColor: active ? Colors.danger : 'transparent',
        borderWidth: 1.5, borderColor: active ? Colors.danger : Colors.cardBorder,
      }}>
        <XIcon size={scale(16)} color={active ? '#fff' : Colors.textMuted} strokeWidth={2.5} />
      </View>
    </TouchableOpacity>
  );
}
