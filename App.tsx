import { Oswald_400Regular, Oswald_600SemiBold, Oswald_700Bold, useFonts } from '@expo-google-fonts/oswald';
import { useEffect, useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import "./global.css";
import { ErrorBoundary } from './src/components/ErrorBoundary';
import { TutorialOverlay } from './src/components/tutorial/TutorialOverlay';
import { UpdateAvailableModal } from './src/components/UpdateAvailableModal';
import { UpdateOptionalModal } from './src/components/UpdateOptionalModal';
import { WaitlistMoveModal } from './src/components/WaitlistMoveModal';
import { clearUser, identifyUser, initSentry } from './src/lib/sentry';
import { supabase } from './src/lib/supabase';
import AppNavigator from './src/navigation/AppNavigator';
import { navigationRef } from './src/navigation/navigationRef';
import { TutorialProvider } from './src/tutorial/TutorialContext';
import { registerForPushNotificationsAsync, savePushToken, setupAndroidNotificationChannel } from './src/utils/pushNotifications';
import { clearScreenCache, hydrateScreenCache } from './src/utils/screenCache';
import { clearRoleCache } from './src/utils/auth';
import { clearAppStart } from './src/utils/appStart';

let Notifications: any;
try { Notifications = require('expo-notifications'); } catch {}

// Disable system font scaling globally so the UI looks consistent
// on all Android devices regardless of accessibility font size settings.
// @ts-ignore
Text.defaultProps = { ...(Text.defaultProps || {}), allowFontScaling: false };
// @ts-ignore
TextInput.defaultProps = { ...(TextInput.defaultProps || {}), allowFontScaling: false };

export default function App() {
  const [fontsLoaded] = useFonts({
    Oswald_400Regular,
    Oswald_600SemiBold,
    Oswald_700Bold,
  });

  const notificationListener = useRef<any>(null);
  const responseListener = useRef<any>(null);
  // Lo guardado de la última vez (menú, reservas): la app abre ya con contenido
  const [cacheReady, setCacheReady] = useState(false);
  useEffect(() => { hydrateScreenCache().finally(() => setCacheReady(true)); }, []);

  useEffect(() => {
    initSentry();
    setupAndroidNotificationChannel();

    // Registrar push token cuando el usuario se autentica: una vez por
    // cuenta y arranque (lo piden el evento y su respaldo de abajo, y antes
    // se guardaba dos veces).
    let pushRegisteredFor: string | null = null;
    const registerPush = (userId: string) => {
      if (pushRegisteredFor === userId) return;
      pushRegisteredFor = userId;
      // Unos segundos después: que no compita con las peticiones del arranque
      setTimeout(() => {
        registerForPushNotificationsAsync().then(token => {
          if (token) savePushToken(token);
        });
      }, 5000);
    };

    // onAuthStateChange cubre login y sesión restaurada al abrir la app.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (session && (event === 'SIGNED_IN' || event === 'INITIAL_SESSION')) {
        registerPush(session.user.id);
        identifyUser(session.user.id, session.user.email);
      } else if (event === 'SIGNED_OUT') {
        pushRegisteredFor = null;
        clearUser();
        clearScreenCache();
        clearRoleCache();
        clearAppStart();
      }
    });

    // Fallback: INITIAL_SESSION puede disparar antes de que el listener esté listo.
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session) registerPush(session.user.id);
    });

    if (Notifications) {
      // Notificación recibida con la app ABIERTA en primer plano
      notificationListener.current = Notifications.addNotificationReceivedListener(() => {
        // setNotificationHandler ya muestra el banner con shouldShowAlert: true
      });

      // Usuario toca una notificación (app en segundo plano o primer plano)
      responseListener.current = Notifications.addNotificationResponseReceivedListener(() => {
        if (navigationRef.isReady()) {
          navigationRef.navigate('Notifications');
        }
      });

      // App abierta DESDE una notificación (estaba cerrada)
      // Delay para dar tiempo al navigator y a que se restaure la sesión
      setTimeout(async () => {
        const response = await Notifications.getLastNotificationResponseAsync();
        if (response && navigationRef.isReady()) {
          navigationRef.navigate('Notifications');
        }
      }, 1500);
    }

    return () => {
      subscription.unsubscribe();
      notificationListener.current?.remove();
      responseListener.current?.remove();
    };
  }, []);

  // Wait for fonts before rendering to avoid font flash
  if (!fontsLoaded || !cacheReady) {
    return <View style={{ flex: 1, backgroundColor: '#08111f' }} />;
  }

  return (
    <SafeAreaProvider>
      <ErrorBoundary>
        <TutorialProvider>
          <AppNavigator />
          <TutorialOverlay />
          <UpdateAvailableModal />
          <UpdateOptionalModal />
          <WaitlistMoveModal />
        </TutorialProvider>
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}