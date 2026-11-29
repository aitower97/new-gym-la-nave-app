jest.mock('../lib/supabase', () => ({ supabase: {} }));

import { projectTemplates, ProjectionTemplate } from '../utils/templateProjection';

const tpl = (over: Partial<ProjectionTemplate>): ProjectionTemplate => ({
  user_id: 'ana', day_of_week: 1, class_time: '11:00:00', class_type: 'CROSS TRAINING',
  valid_from: null, valid_until: null, ...over,
});
// 2027-01-11 y 2027-01-18 son lunes
const lunes11 = { id: 'c1', class_date: '2027-01-11', class_time: '11:00:00', class_type: 'CROSS TRAINING' };
const lunes18 = { id: 'c2', class_date: '2027-01-18', class_time: '11:00:00', class_type: 'CROSS TRAINING' };
const AFTER = '2026-12-31';

describe('projectTemplates', () => {
  it('prevé al socio en su día, hora y tipo', () => {
    expect(projectTemplates([tpl({})], [lunes11], new Set(), AFTER)).toEqual({ c1: ['ana'] });
  });

  it('no prevé otra hora ni otro tipo', () => {
    const otra = { ...lunes11, class_time: '10:00:00' };
    const tipo = { ...lunes11, id: 'c3', class_type: 'HALTEROFILIA' };
    expect(projectTemplates([tpl({})], [otra, tipo], new Set(), AFTER)).toEqual({});
  });

  it('quien ya tiene reserva o se borró de la clase no sale', () => {
    expect(projectTemplates([tpl({})], [lunes11], new Set(['ana|c1']), AFTER)).toEqual({});
  });

  it('dentro del horizonte nocturno no se prevé', () => {
    expect(projectTemplates([tpl({})], [lunes11], new Set(), '2027-01-11')).toEqual({});
  });

  it('una plantilla con fechas sin clases (vacaciones) tapa a "Siempre"', () => {
    const vacaciones = tpl({ day_of_week: 0, class_time: '00:00:00', class_type: '', valid_from: '2027-01-11', valid_until: '2027-01-17' });
    expect(projectTemplates([tpl({}), vacaciones], [lunes11, lunes18], new Set(), AFTER)).toEqual({ c2: ['ana'] });
  });
});

describe('projectTemplates con solo espera', () => {
  it('una fila de solo espera no se prevé como asistente', () => {
    expect(projectTemplates([tpl({ waitlist_only: true })], [lunes11], new Set(), AFTER)).toEqual({});
  });
});

describe('projectionStartAfter', () => {
  it('hoy + 14 días en formato YYYY-MM-DD', () => {
    const { projectionStartAfter } = require('../utils/templateProjection');
    expect(projectionStartAfter(new Date(2026, 10, 29, 10))).toBe('2026-12-13');
    expect(projectionStartAfter(new Date(2026, 11, 25, 23, 30))).toBe('2027-01-08');
  });
});
