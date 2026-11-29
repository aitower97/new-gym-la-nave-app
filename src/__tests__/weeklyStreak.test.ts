jest.mock('../lib/supabase', () => ({ supabase: {} }));
jest.mock('@react-native-async-storage/async-storage', () => ({ getItem: jest.fn(), setItem: jest.fn() }));

describe('weeklyStreakFromDates', () => {
  // Se importa dentro para no arrastrar la pantalla entera si falla el mock
  const load = () => require('../utils/weeklyStreak').weeklyStreakFromDates as (d: string[], t: Date) => number;

  it('cuenta semanas seguidas hasta la actual', () => {
    const f = load();
    // Domingo 29/11/2026: semanas del 23, 16 y 9 de noviembre con reserva
    expect(f(['2026-11-24', '2026-11-17', '2026-11-10'], new Date(2026, 10, 29))).toBe(3);
  });

  it('se corta en la primera semana sin reservas', () => {
    const f = load();
    expect(f(['2026-11-24', '2026-11-03'], new Date(2026, 10, 29))).toBe(1);
  });

  it('sin reservas, 0', () => {
    expect(load()([], new Date(2026, 10, 29))).toBe(0);
  });
});
