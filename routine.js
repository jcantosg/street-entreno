// Rutina por defecto (4 semanas) y biblioteca de ejercicios.
// La app guarda su propia copia editable ("se.prog"); esto solo se usa la primera vez
// o al pulsar "Restaurar rutina original".
// rest = descanso objetivo en segundos (para rangos se usa el mínimo).
// bw = ejercicio con peso corporal: el 1RM estimado suma tu peso al lastre/asistencia.
const MUSCLES = ['Espalda', 'Pecho', 'Hombro', 'Bíceps', 'Tríceps', 'Pierna', 'Core', 'Otros'];

const EX = {
  domSup: {
    name: 'Dominadas Supinas (Zlat)', sets: 3, reps: '6', rest: 180, restLabel: '3-5 min', group: 'Espalda', bw: true,
    muscles: 'Dorsal, bíceps, braquial',
    desc: 'Tracción vertical con las palmas hacia ti, manos a la anchura de los hombros. Recorrido completo: brazos estirados abajo y barbilla por encima de la barra arriba.',
    cues: ['Escápulas abajo y atrás antes de tirar', 'Lleva los codos hacia las costillas', 'Baja controlado en 2-3 s', 'Sin balanceo: core y glúteo apretados'],
    easier: 'Asistida con banda o solo negativas lentas', harder: 'Más lastre o pausa de 2 s arriba',
  },
  domPro: {
    name: 'Dominadas Pronas (Zlat)', sets: 3, reps: '6', rest: 180, restLabel: '3-5 min', group: 'Espalda', bw: true,
    muscles: 'Dorsal, redondo mayor, braquiorradial',
    desc: 'Tracción vertical con las palmas hacia delante, manos algo más abiertas que los hombros.',
    cues: ['Empieza colgado con los hombros activos', 'Pecho hacia la barra', 'Codos hacia abajo y atrás', 'Bajada completa sin soltar la tensión'],
    easier: 'Banda elástica o remo australiano', harder: 'Más lastre o dominadas arqueras',
  },
  fondos: {
    name: 'Fondos Lastrados (Zlat)', sets: 3, reps: '6', rest: 180, restLabel: '3-5 min', group: 'Pecho', bw: true,
    muscles: 'Pectoral inferior, tríceps, deltoide anterior',
    desc: 'Fondos en paralelas con lastre. Baja hasta que el hombro quede a la altura del codo o algo por debajo y sube hasta bloquear.',
    cues: ['Tronco algo inclinado hacia delante', 'Hombros lejos de las orejas', 'Codos hacia atrás, no abiertos', 'Sin rebote abajo'],
    easier: 'Con banda o fondos en banco', harder: 'Más lastre o fondos en anillas',
  },
  remo: {
    name: 'Remo Anillas (codos cerrados)', sets: 3, reps: '10-12', rest: 90, restLabel: '90 s', group: 'Espalda', bw: true,
    muscles: 'Dorsal, romboides, bíceps',
    desc: 'Remo invertido en anillas con los codos pegados al cuerpo. Cuerpo en tabla; tira hasta que las anillas lleguen al pecho.',
    cues: ['Cuerpo recto de talones a cabeza', 'Junta las escápulas al final', 'Pausa de 1 s arriba'],
    easier: 'Pies más atrás (cuerpo más vertical)', harder: 'Pies elevados o chaleco lastrado',
  },
  remoBulg: {
    name: 'Remo Búlgaro Anillas (codos abiertos)', sets: 3, reps: '10-12', rest: 90, restLabel: '90 s', group: 'Espalda', bw: true,
    muscles: 'Deltoide posterior, romboides, trapecio medio',
    desc: 'Remo en anillas con los codos abiertos (en T), tirando hacia el pecho alto.',
    cues: ['Codos a la altura de los hombros', 'Gira un poco las anillas hacia fuera', 'Controla la bajada'],
    easier: 'Cuerpo más vertical', harder: 'Pies elevados',
  },
  press: {
    name: 'Press Militar Mancuernas (neutro)', sets: 3, reps: '8-10', rest: 120, restLabel: '2 min', group: 'Hombro', bw: false,
    muscles: 'Deltoide anterior y medio, tríceps',
    desc: 'Press de hombros con mancuernas y agarre neutro (palmas enfrentadas), de pie o sentado.',
    cues: ['Costillas abajo: no arquees la lumbar', 'Sube en línea recta sobre los hombros', 'Baja hasta la altura de la barbilla'],
    easier: 'Menos peso o sentado con respaldo', harder: 'Más peso o flexiones en pino contra la pared',
  },
  flexAn: {
    name: 'Flexiones Anillas (pausa + RTO)', sets: 3, reps: '10-15', rest: 120, restLabel: '2 min', group: 'Pecho', bw: true,
    muscles: 'Pectoral, tríceps, deltoide anterior, core',
    desc: 'Flexiones en anillas con pausa abajo y rotación de las anillas hacia fuera (RTO) al bloquear arriba.',
    cues: ['Anillas pegadas al cuerpo', 'Pausa de 1-2 s abajo', 'Arriba gira las palmas hacia delante'],
    easier: 'Anillas más altas', harder: 'Pies elevados o chaleco lastrado',
  },
  face: {
    name: 'Face Pulls', sets: 3, reps: '12-15', rest: 90, restLabel: '90 s', group: 'Hombro', bw: false,
    muscles: 'Deltoide posterior, manguito rotador, trapecio medio',
    desc: 'Tirón con banda o polea hacia la cara, separando las manos y rotando hacia fuera al final.',
    cues: ['Codos altos', 'Acaba con los puños junto a las orejas', 'Pausa de 1 s'],
    easier: 'Banda más suave', harder: 'Más resistencia o pausa más larga',
  },
  elev: {
    name: 'Elevaciones Laterales', sets: 3, reps: '12-15', rest: 90, restLabel: '90 s', group: 'Hombro', bw: false,
    muscles: 'Deltoide medio',
    desc: 'Elevaciones laterales con mancuernas hasta la altura de los hombros.',
    cues: ['Codos algo flexionados', 'Sube con el codo, no con la mano', 'Sin impulso'],
    easier: 'Menos peso', harder: 'Más peso o bajada lenta de 3 s',
  },
  rotExt: {
    name: 'Rotaciones Externas Hombro', sets: 3, reps: '15/lado', rest: 60, restLabel: '60 s', group: 'Hombro', bw: false,
    muscles: 'Infraespinoso, redondo menor',
    desc: 'Rotación externa con banda o mancuerna ligera, con el codo pegado al costado a 90°.',
    cues: ['Codo fijo', 'Movimiento lento', 'Carga ligera'],
    easier: 'Banda más suave', harder: 'Rotación con el brazo separado a 90°',
  },
  martillo: {
    name: 'Curl Martillo Simultáneo', sets: 2, reps: '10-12', rest: 90, restLabel: '90 s', group: 'Bíceps', bw: false,
    muscles: 'Braquial, braquiorradial, bíceps',
    desc: 'Curl con mancuernas en agarre neutro, los dos brazos a la vez.',
    cues: ['Codos quietos junto al cuerpo', 'Sin balancear el tronco', 'Baja del todo'],
    easier: 'Alterno o menos peso', harder: 'Más peso o bajada lenta',
  },
  sent: {
    name: 'Sentadilla Profunda (talones + pausa 2s)', sets: 3, reps: '10-12', rest: 120, restLabel: '2 min', group: 'Pierna', bw: true,
    muscles: 'Cuádriceps, glúteo, aductores',
    desc: 'Sentadilla profunda con los talones elevados y pausa de 2 s abajo.',
    cues: ['Rodillas en la dirección de los pies', 'Tronco erguido', 'Pausa sin rebote'],
    easier: 'Sentadilla a caja', harder: 'Lastre con mancuernas o chaleco',
  },
  bulg: {
    name: 'Sentadilla Búlgara o Zancadas', sets: 3, reps: '8-10/p', rest: 120, restLabel: '2 min', group: 'Pierna', bw: true,
    muscles: 'Cuádriceps, glúteo',
    desc: 'Sentadilla búlgara con el pie de atrás sobre un banco, o zancadas alternas.',
    cues: ['Rodilla delantera estable', 'Baja en vertical', 'Empuja con el talón delantero'],
    easier: 'Zancada estática sin banco', harder: 'Con mancuernas',
  },
  femoral: {
    name: 'Curl Femoral Anillas (o RDL 1p)', sets: 3, reps: '10-12', rest: 90, restLabel: '90 s', group: 'Pierna', bw: true,
    muscles: 'Isquiotibiales, glúteo',
    desc: 'Talones en las anillas y cadera arriba: flexiona las rodillas llevando los talones al glúteo. Alternativa: peso muerto rumano a una pierna.',
    cues: ['Cadera alta todo el recorrido', 'Controla la vuelta'],
    easier: 'Puente de glúteo con anillas', harder: 'A una pierna',
  },
  rueda: {
    name: 'Rueda Abdominal', sets: 3, reps: '10-12', rest: 90, restLabel: '90 s', group: 'Core', bw: true,
    muscles: 'Recto abdominal, oblicuos, serrato',
    desc: 'Desde rodillas, rueda hacia delante hasta donde mantengas la espalda neutra y vuelve.',
    cues: ['Pelvis en retroversión', 'No hundas la lumbar', 'Brazos rectos'],
    easier: 'Recorrido corto o contra la pared', harder: 'Desde los pies',
  },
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
  { note: 'Solo Supinas · Sin Curl Martillo',
    days: { lun: dayA('domSup'), mie: dayB('domSup'), jue: dayC(), vie: dayA('domSup') } },
  { note: 'Solo Supinas · Sin Curl Martillo',
    days: { lun: dayA('domSup'), mie: dayB('domSup'), jue: dayC(), vie: dayA('domSup') } },
  { note: 'Lun Prona · Mié Supina · Vie Prona',
    days: { lun: dayA('domPro', true), mie: dayB('domSup'), jue: dayC(), vie: dayA('domPro', true) } },
  { note: 'Lun Supina · Mié Prona · Vie Supina',
    days: { lun: dayA('domSup'), mie: dayB('domPro', true), jue: dayC(), vie: dayA('domSup') } },
];

const DAY_NAMES = { lun: 'Lunes', mar: 'Martes', mie: 'Miércoles', jue: 'Jueves', vie: 'Viernes', sab: 'Sábado', dom: 'Domingo' };
const DAY_ALL = ['lun', 'mar', 'mie', 'jue', 'vie', 'sab', 'dom'];
const defaultProg = () => JSON.parse(JSON.stringify({ ex: EX, weeks: WEEKS }));
