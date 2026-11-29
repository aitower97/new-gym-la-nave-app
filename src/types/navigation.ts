export type RootStackParamList = {
  Welcome: undefined;
  Login: undefined;
  Register: undefined;
  ForgotPassword: undefined;
  EmailVerification: { email: string };
  // Alta obligatoria: login social o socio sin consentimiento registrado
  CompleteProfile: { appleName?: string } | undefined;
  MainMenu: { 
    email: string;
    name?: string;
  };
  Home: {
    email: string;
    name?: string;
  };
  Profile: {
    email: string;
    name?: string;
  };
  AdminDashboard: {
    email: string;
    name?: string;
  };
  AdminTemplates: undefined;
  AdminClasses: undefined;
  AdminBookingSettings: undefined;
  AdminContent: undefined;
  AdminNotifications: undefined;
  AdminUsers: undefined;
  AdminPlans: undefined;
  AdminPlanForm: { planId?: string };
  AdminCreateClass: {
    initialDate?: string;
  };
  AdminCreateRecurringClass: undefined;
  AdminClassDetail: { classId: string };
  AdminEditClass: { classId: string };
  Notifications: undefined;
  MyClasses: { email: string; name?: string };
  Reservation: { email: string; name?: string };
  /** mode 'waitlist': apuntar a la lista de espera en vez de reservar */
  AdminClassPreBook: { classId: string; mode?: 'waitlist' };
  /** Orden fijo de la espera de un horario recurrente (day_of_week: 0 = domingo) */
  AdminWaitlistOrder: { dayOfWeek: number; classTime: string; classType: string };
  AdminUserTemplates: { userId: string };
  AdminEditUser: { userId?: string };  // sin userId = crear nuevo usuario
  Workout: { email?: string; name?: string; date?: string; openAdd?: boolean; prefillName?: string };
  WorkoutProgress: { email?: string; name?: string };
  // catalogExerciseId: ejercicio del catálogo (Mi progreso); exerciseId: una fila de entreno concreta
  WorkoutHistory: { email?: string; name?: string; exerciseId?: string; exerciseName?: string; catalogExerciseId?: string };
  WorkoutDay: { date: string; email?: string; name?: string };
  BlockReview: { email?: string; name?: string };
  AdminWorkout: undefined;
  AdminUserWorkout: { userId: string; userName: string };
  AdminUserActivity: { userId: string; userName: string };
  AdminExercises: undefined;
};

// Tipos para las clases
export interface ClassSession {
  id: string;
  name: string;
  time: string;
  maxSpots: number;
  bookedUsers: User[];
  status: 'available' | 'full' | 'finished';
}

export interface User {
  id: string;
  name: string;
  avatar: string | null;
  fullName?: string | null;
  email?: string | null;
  /** Solo admin: true vino · false no vino · null sin marcar */
  attended?: boolean | null;
}

export interface ClassWithBookings {
  id: string;
  name: string;
  class_date: string;
  class_time: string;
  max_spots: number;
  class_type: string;
  bookedUsers: User[];
  status: 'available' | 'full' | 'finished';
  isBookedByMe?: boolean;
  /** Fecha (ISO) a partir de la cual deja de estar bloqueada por el cutoff de reserva. null = sin bloqueo. */
  unlockAt?: string | null;
  /** Solo admin: socios de plantilla que irán y aún no tienen reserva (clase a más de 14 días) */
  plannedUsers?: User[];
}