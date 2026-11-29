import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { ComponentType, useEffect, useRef, useState } from 'react';
import {
  Alert,
  FlatList,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { BarbellIcon, BellIcon, CalendarCheckIcon, CalendarIcon, ChevronLeftIcon, ClockIcon, CreditCardIcon, EditIcon, HourglassIcon, ShieldIcon, TrashIcon, UserIcon, XIcon } from '../components/Icons';
import { ScreenWrapper } from '../components/ScreenWrapper';
import { Bone, FadeInView, SkeletonGroup } from '../components/ui';
import { supabase } from '../lib/supabase';
import { Colors, scale } from '../theme';
import { RootStackParamList } from '../types/navigation';
import { useRefreshOnReturn, useTransitionDone } from '../hooks/useScreenTransition';
import { deleteNotification, markAllNotificationsAsRead, markNotificationAsRead } from '../utils/notifications';
import { splitLinks } from '../utils/links';

type Props = {
  navigation: NativeStackNavigationProp<RootStackParamList, 'Notifications'>;
};

interface Notification {
  id: string;
  type: string;
  title: string;
  message: string;
  class_id: string | null;
  read: boolean;
  created_at: string;
  icon_key: string | null;
}

/** Mismo catálogo de 8 iconos que el admin elige en AdminNotificationsScreen. */
const ICON_BY_KEY: Record<string, ComponentType<{ size: number; color: string; strokeWidth: number }>> = {
  bell: BellIcon,
  calendar: CalendarIcon,
  hourglass: HourglassIcon,
  clock: ClockIcon,
  'credit-card': CreditCardIcon,
  barbell: BarbellIcon,
  shield: ShieldIcon,
  user: UserIcon,
};

export default function NotificationsScreen({ navigation }: Props) {
  const transitionDone = useTransitionDone(navigation);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(true);

  // Sin suscripción Realtime a propósito: `notifications` no está en la
  // publicación supabase_realtime (nunca llegaba nada) y cada conexión
  // despertaba el servicio Realtime, cuyas particiones internas provocan una
  // recarga del esquema de la API y dejan todas las peticiones colgadas unos
  // segundos. Se recarga al entrar en la pantalla, que es lo que ya pasaba.
  const hasLoadedRef = useRef(false);

  useEffect(() => {
    loadNotifications();
  }, []);

  // Al volver (no al abrir: eso ya carga arriba), tras la animación
  useRefreshOnReturn(navigation, () => loadNotifications());

  async function loadNotifications() {
    try {
      // Skeleton solo si aún no hay nada de la lista en pantalla; al volver a la
      // pantalla se refresca por debajo sin quitar lo que ya se ve.
      if (!hasLoadedRef.current) setLoading(true);
      hasLoadedRef.current = true;
      // getSession lee la sesión guardada en el móvil; getUser iba a la red
      const { data: { session } } = await supabase.auth.getSession();
      const user = session?.user;
      if (!user) return;

      const { data, error } = await supabase
        .from('notifications')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        // Los más recientes: los avisos viejos no se miran y la lista crece
        // cada semana (~3 por socio)
        .limit(100);

      if (error) throw error;
      setNotifications(data || []);
    } catch (error: any) {
      console.error('Error loading notifications:', error);
    } finally {
      setLoading(false);
    }
  }

  async function handleMarkAsRead(notificationId: string) {
    try {
      // Al momento en pantalla; sin volver a descargar la lista entera
      setNotifications(prev => prev.map(n => (n.id === notificationId ? { ...n, read: true } : n)));
      await markNotificationAsRead(notificationId);
    } catch (error: any) {
      console.error('Error marking notification as read:', error);
    }
  }

  async function handleMarkAllAsRead() {
    try {
      await markAllNotificationsAsRead();
      // Recargar inmediatamente
      await loadNotifications();
    } catch (error: any) {
      console.error('Error marking all as read:', error);
    }
  }

  async function handleDelete(notificationId: string) {
    Alert.alert(
      'Eliminar notificación',
      '¿Estás seguro?',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Eliminar',
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteNotification(notificationId);
              loadNotifications();
            } catch (error: any) {
              console.error('Error deleting notification:', error);
            }
          },
        },
      ]
    );
  }

  const unreadCount = notifications.filter(n => !n.read).length;

  function renderNotification(notification: Notification) {
    const isUnread = !notification.read;
    const date = new Date(notification.created_at);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);

    let timeAgo = '';
    if (diffMins < 1) timeAgo = 'Ahora';
    else if (diffMins < 60) timeAgo = `Hace ${diffMins}m`;
    else if (diffHours < 24) timeAgo = `Hace ${diffHours}h`;
    else if (diffDays === 1) timeAgo = 'Ayer';
    else timeAgo = `Hace ${diffDays}d`;

    const iconSize = scale(18);
    const iconColor = isUnread ? Colors.blue400 : Colors.textSecondary;
    // icon_key es el elegido por el admin al crear la plantilla —
    // prioridad sobre el type, que solo cubre las transaccionales
    // (canceladas/modificadas/etc.) y las notificaciones antiguas
    // sin plantilla detrás (icon_key null).
    const IconByKey = notification.icon_key ? ICON_BY_KEY[notification.icon_key] : null;
    const NotifIcon = IconByKey ? <IconByKey size={iconSize} color={iconColor} strokeWidth={2} /> :
      notification.type === 'class_cancelled' ? <TrashIcon size={iconSize} color={iconColor} strokeWidth={2} /> :
      notification.type === 'class_modified' ? <EditIcon size={iconSize} color={iconColor} strokeWidth={2} /> :
      notification.type === 'booking_removed' ? <UserIcon size={iconSize} color={iconColor} strokeWidth={2} /> :
      notification.type === 'booking_created' ? <CalendarCheckIcon size={iconSize} color={iconColor} strokeWidth={2} /> :
      (notification.type === 'payment_due' || notification.type === 'payment_blocked') ? <CreditCardIcon size={iconSize} color={iconColor} strokeWidth={2} /> :
      notification.type.startsWith('waitlist_') ? <HourglassIcon size={iconSize} color={iconColor} strokeWidth={2} /> :
      <BellIcon size={iconSize} color={iconColor} strokeWidth={2} />;

    return (
        <Pressable
          key={notification.id}
          style={[
            styles.notificationCard,
            isUnread && styles.notificationCardUnread,
          ]}
          onPress={() => {
            if (isUnread) {
              handleMarkAsRead(notification.id);
            }
          }}
        >
        <View style={styles.notificationIcon}>
          {NotifIcon}
        </View>
        <View style={styles.notificationContent}>
          <View style={styles.notificationHeader}>
            <Text style={[
              styles.notificationTitle,
              isUnread && styles.notificationTitleUnread,
            ]}>
              {notification.title}
            </Text>
            {isUnread && <View style={styles.unreadDot} />}
          </View>
          <Text style={styles.notificationMessage}>
            {splitLinks(notification.message).map((part, i) =>
              part.url ? (
                <Text
                  key={i}
                  style={styles.notificationLink}
                  suppressHighlighting
                  onPress={() => {
                    if (isUnread) handleMarkAsRead(notification.id);
                    Linking.openURL(part.url!).catch(() => {});
                  }}
                >
                  {part.text}
                </Text>
              ) : (
                part.text
              )
            )}
          </Text>
          <Text style={styles.notificationTime}>{timeAgo}</Text>
        </View>
        <Pressable
          style={styles.deleteBtn}
          onPress={() => handleDelete(notification.id)}
        >
          <XIcon size={16} color="#EF4444" strokeWidth={2.5} />
        </Pressable>
      </Pressable>
    );
  }

  return (
    <ScreenWrapper>
      <View style={styles.container}>
        {/* Header */}
        <View style={[styles.header, { paddingTop: scale(12) }]}>
          <Pressable onPress={() => navigation.goBack()} style={styles.backBtn}>
            <ChevronLeftIcon size={scale(22)} color={Colors.textSecondary} />
        </Pressable>
        <View style={styles.headerContent}>
          <Text style={styles.title}>Notificaciones</Text>
          <Text style={styles.subtitle}>
            {unreadCount > 0 ? `${unreadCount} sin leer` : 'Todas leídas'}
          </Text>
        </View>
        {unreadCount > 0 && (
          <Pressable onPress={handleMarkAllAsRead} style={styles.markAllBtn}>
            <Text style={styles.markAllBtnText}>Marcar todas</Text>
          </Pressable>
        )}
      </View>

        {loading || !transitionDone ? (
        <ScrollView style={styles.scrollView}>
          <SkeletonGroup style={styles.notificationsList}>
            {[0, 1, 2, 3, 4].map(i => (
              <View key={i} style={[styles.notificationCard, { borderColor: 'rgba(255,255,255,0.06)' }]}>
                <Bone width={40} height={40} radius={20} style={{ marginRight: 12 }} />
                <View style={{ flex: 1, gap: 6 }}>
                  <Bone width="55%" height={18} />
                  <Bone width="95%" height={14} />
                  <Bone width="75%" height={14} />
                  <Bone width="25%" height={12} />
                </View>
                <Bone width={32} height={32} radius={16} style={{ marginLeft: 8 }} />
              </View>
            ))}
          </SkeletonGroup>
        </ScrollView>
        ) : notifications.length === 0 ? (
        <ScrollView style={styles.scrollView}>
          <View style={styles.emptyState}>
            <View style={styles.emptyIconBox}>
              <BellIcon size={scale(32)} color="rgba(255,255,255,0.2)" strokeWidth={1.5} />
            </View>
            <Text style={styles.emptyTitle}>Sin notificaciones</Text>
            <Text style={styles.emptyText}>
              Te avisaremos cuando haya cambios en tus clases
            </Text>
          </View>
        </ScrollView>
        ) : (
          <FadeInView style={styles.scrollView}>
            {/* Lista virtualizada: solo se pintan los avisos que se ven */}
            <FlatList
              data={notifications}
              keyExtractor={(n) => n.id}
              renderItem={({ item }) => renderNotification(item)}
              contentContainerStyle={[styles.notificationsList, { paddingBottom: 60 }]}
              initialNumToRender={10}
              windowSize={7}
              removeClippedSubviews={Platform.OS === 'android'}
            />
          </FadeInView>
        )}
    </View>
  </ScreenWrapper>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0a0f1a',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 20,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.1)',
  },
  backBtn: {
    width: scale(40),
    height: scale(40),
    borderRadius: scale(20),
    backgroundColor: Colors.card,
    borderWidth: 1,
    borderColor: Colors.cardBorder,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  backIcon: {
    fontSize: 24,
    color: '#fff',
  },
  headerContent: {
    flex: 1,
  },
  title: {
    fontSize: 22,
    fontWeight: 'bold',
    color: '#fff',
    marginBottom: 4,
  },
  subtitle: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.6)',
  },
  markAllBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: 'rgba(59,130,246,0.2)',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(59,130,246,0.3)',
  },
  markAllBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#3B82F6',
  },
  scrollView: {
    flex: 1,
  },
  loadingContainer: {
    paddingVertical: 60,
    alignItems: 'center',
  },
  emptyState: {
    paddingVertical: 80,
    paddingHorizontal: 40,
    alignItems: 'center',
  },
  emptyIcon: {
    fontSize: 64,
    marginBottom: 16,
  },
  emptyIconBox: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: 'rgba(255,255,255,0.04)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#fff',
    marginBottom: 8,
  },
  emptyText: {
    fontSize: 14,
    color: 'rgba(255,255,255,0.6)',
    textAlign: 'center',
  },
  notificationsList: {
    padding: 20,
  },
  notificationCard: {
    flexDirection: 'row',
    padding: 16,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    marginBottom: 12,
  },
  notificationCardUnread: {
    backgroundColor: 'rgba(59,130,246,0.1)',
    borderColor: 'rgba(59,130,246,0.3)',
  },
  notificationIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  notificationIconText: {
    fontSize: 20,
  },
  notificationContent: {
    flex: 1,
  },
  notificationHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 4,
  },
  notificationTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: 'rgba(255,255,255,0.8)',
    flex: 1,
  },
  notificationTitleUnread: {
    color: '#fff',
    fontWeight: 'bold',
  },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#3B82F6',
    marginLeft: 8,
  },
  notificationMessage: {
    fontSize: 14,
    color: 'rgba(255,255,255,0.7)',
    marginBottom: 6,
    lineHeight: 20,
  },
  notificationLink: {
    color: Colors.blue400,
    textDecorationLine: 'underline',
  },
  notificationTime: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.5)',
  },
  deleteBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(239,68,68,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
  },
  deleteBtnText: {
    fontSize: 16,
    color: '#EF4444',
    fontWeight: '600',
  },
});