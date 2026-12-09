// Rutina de 4 semanas. rest = descanso objetivo en segundos (para rangos se usa el mínimo).
const EX = {
  domSup:   { name: 'Dominadas Supinas (Zlat)', sets: 3, reps: '6', rest: 180, restLabel: '3-5 min' },
  domPro:   { name: 'Dominadas Pronas (Zlat)', sets: 3, reps: '6', rest: 180, restLabel: '3-5 min' },
  fondos:   { name: 'Fondos Lastrados (Zlat)', sets: 3, reps: '6', rest: 180, restLabel: '3-5 min' },
  remo:     { name: 'Remo Anillas (codos cerrados)', sets: 3, reps: '10-12', rest: 90, restLabel: '90 s' },
  remoBulg: { name: 'Remo Búlgaro Anillas (codos abiertos)', sets: 3, reps: '10-12', rest: 90, restLabel: '90 s' },
  press:    { name: 'Press Militar Mancuernas (neutro)', sets: 3, reps: '8-10', rest: 120, restLabel: '2 min' },
  flexAn:   { name: 'Flexiones Anillas (pausa + RTO)', sets: 3, reps: '10-15', rest: 120, restLabel: '2 min' },
  face:     { name: 'Face Pulls', sets: 3, reps: '12-15', rest: 90, restLabel: '90 s' },
  elev:     { name: 'Elevaciones Laterales', sets: 3, reps: '12-15', rest: 90, restLabel: '90 s' },
  rotExt:   { name: 'Rotaciones Externas Hombro', sets: 3, reps: '15/lado', rest: 60, restLabel: '60 s' },
  martillo: { name: 'Curl Martillo Simultáneo', sets: 2, reps: '10-12', rest: 90, restLabel: '90 s' },
  sent:     { name: 'Sentadilla Profunda (talones + pausa 2s)', sets: 3, reps: '10-12', rest: 120, restLabel: '2 min' },
  bulg:     { name: 'Sentadilla Búlgara o Zancadas', sets: 3, reps: '8-10/p', rest: 120, restLabel: '2 min' },
  femoral:  { name: 'Curl Femoral Anillas (o RDL 1p)', sets: 3, reps: '10-12', rest: 90, restLabel: '90 s' },
  rueda:    { name: 'Rueda Abdominal', sets: 3, reps: '10-12', rest: 90, restLabel: '90 s' },
};

const dayA = (dom, curl) => [
  { session: 'Mañana', ex: [dom, 'fondos'] },
  { session: 'Tarde', ex: ['remo', 'press', 'face', 'elev', ...(curl ? ['martillo'] : [])] },
];
const dayB = (dom, curl) => [
  { session: 'Mañana', ex: [dom, 'fondos'] },
  { session: 'Tarde', ex: ['remoBulg', 'flexAn', 'face', 'rotExt', ...(curl ? ['martillo'] : [])] },
];
const dayC = () => [{ session: 'Mañana', ex: ['sent', 'bulg', 'femoral', 'rueda'] }];

const WEEKS = [
  { n: 1, note: 'Solo Supinas · Sin Curl Martillo',
    days: { lun: dayA('domSup'), mie: dayB('domSup'), jue: dayC(), vie: dayA('domSup') } },
  { n: 2, note: 'Solo Supinas · Sin Curl Martillo',
    days: { lun: dayA('domSup'), mie: dayB('domSup'), jue: dayC(), vie: dayA('domSup') } },
  { n: 3, note: 'Lun Prona · Mié Supina · Vie Prona',
    days: { lun: dayA('domPro', true), mie: dayB('domSup'), jue: dayC(), vie: dayA('domPro', true) } },
  { n: 4, note: 'Lun Supina · Mié Prona · Vie Supina',
    days: { lun: dayA('domSup'), mie: dayB('domPro', true), jue: dayC(), vie: dayA('domSup') } },
];

const DAY_NAMES = { lun: 'Lunes', mie: 'Miércoles', jue: 'Jueves', vie: 'Viernes' };
const DAY_ORDER = ['lun', 'mie', 'jue', 'vie'];
