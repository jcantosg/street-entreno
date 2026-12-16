'use strict';

// ---------- Almacenamiento ----------
// Cada valor se guarda como { t: marca de tiempo, v: valor } en IndexedDB y en localStorage.
// IndexedDB confirma la escritura en disco; localStorage en iOS puede perder lo último
// si se cierra la app justo después. Al arrancar se usa la copia más reciente de las dos.
const LS = {
  raw(k) { try { const x = JSON.parse(localStorage.getItem(k)); return x && typeof x === 'object' && 't' in x && 'v' in x ? x : (x == null ? null : { t: 0, v: x }); } catch { return null; } },
  set(k, rec) { try { localStorage.setItem(k, JSON.stringify(rec)); } catch {} },
};
const IDB = {
  db: null,
  open() {
    return new Promise((res) => {
      if (!('indexedDB' in window)) return res(null);
      const r = indexedDB.open('street-entreno', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => { this.db = r.result; res(this.db); };
      r.onerror = () => res(null);
    });
  },
  get(k) {
    return new Promise((res) => {
      if (!this.db) return res(null);
      const q = this.db.transaction('kv').objectStore('kv').get(k);
      q.onsuccess = () => res(q.result ?? null); q.onerror = () => res(null);
    });
  },
  set(k, rec) {
    if (!this.db) return;
    try { this.db.transaction('kv', 'readwrite', { durability: 'strict' }).objectStore('kv').put(rec, k); } catch {}
  },
};
const store = (k, v) => { const rec = { t: Date.now(), v }; LS.set(k, rec); IDB.set(k, rec); };
async function load(k, d) {
  const a = LS.raw(k), b = await IDB.get(k);
  const best = !a ? b : !b ? a : (b.t >= a.t ? b : a);
  return best ? best.v ?? d : d;
}

let logs = {};      // { "w1-lun": { date, sets: { setKey: {...} } } }
let weekly = {};    // { inicio: {...}, s1: {...} }
let timer = null;   // { start, dur, setKey, wkey, next, pausedAt }
let draft = null;   // { wkey, key, peso, reps, rir, notas } serie a medio rellenar
let prog = null;    // { ex: { id: {...} }, weeks: [{ note, days: { lun: [{ session, ex: [ids] }] } }] }
const saveProg = () => store('se.prog', prog);
const saveLogs = () => store('se.logs', logs);
const saveWeekly = () => store('se.weekly', weekly);
const saveTimer = () => store('se.timer', timer);
const saveDraft = () => store('se.draft', draft);
const saveView = () => store('se.view', { view: state.view, week: state.week, day: state.day });

// ---------- Helpers ----------
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (sec) => { const s = Math.max(0, Math.round(sec)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const fmtRest = (sec) => (sec == null ? '' : sec >= 60 ? `${Math.floor(sec / 60)} min${sec % 60 ? ` ${sec % 60} s` : ''}` : `${sec} s`);
const today = () => new Date().toISOString().slice(0, 10);
const wkey = (w, d) => `w${w}-${d}`;
const exOf = (id) => prog.ex[id];
const restL = (e) => e.restLabel || fmtRest(e.rest);
const daysOf = (w) => DAY_ALL.filter((d) => prog.weeks[w - 1]?.days[d]);
// Todos los días de la rutina en orden: [[semana, día], ...]
const order = () => prog.weeks.flatMap((_, i) => daysOf(i + 1).map((d) => [i + 1, d]));
const fmtN = (n) => String(Math.round(n * 10) / 10).replace('.', ',');
// Kg con formato: con peso corporal lleva signo (+ lastre, − asistencia): "+20 kg", "-10 kg", "0 kg"; si no, "12,5 kg".
const fmtKg = (n, bw = true) => `${bw && n > 0 ? '+' : n < 0 ? '-' : ''}${fmtN(Math.abs(n))} kg`;
// Kg de un texto de peso: "-10 kg" → -10, "+15 kg" → 15, "10 kg/u" → 10, "" → null.
const kgOf = (p) => { const m = String(p ?? '').replace(',', '.').match(/([+-]?)\s*(\d+(?:\.\d+)?)/); return m ? (m[1] === '-' ? -1 : 1) * parseFloat(m[2]) : null; };
const repsOf = (r) => parseInt(r, 10) || 0;

// Rutina guardada + campos nuevos de la biblioteca por defecto que aún no tenga.
function mergeProg(p) {
  if (!p?.weeks?.length || !p.ex) return defaultProg();
  const d = defaultProg();
  for (const id in d.ex) p.ex[id] = p.ex[id] ? { ...d.ex[id], ...p.ex[id] } : d.ex[id];
  return p;
}

function flatSets(week, day) {
  const out = [];
  (prog.weeks[week - 1]?.days[day] || []).forEach((blk) => {
    blk.ex.forEach((id) => {
      const e = exOf(id);
      if (!e) return;
      for (let i = 1; i <= e.sets; i++) {
        out.push({ key: `${blk.session}|${id}|${i}`, session: blk.session, id, ex: e, n: i });
      }
    });
  });
  return out;
}

function progress(week, day) {
  const sets = flatSets(week, day);
  const l = logs[wkey(week, day)];
  const done = sets.filter((s) => l?.sets?.[s.key]).length;
  const closed = !!l?.closed; // "Finalizar entreno": cerrado aunque falten series
  return { done, total: sets.length, closed, finished: closed || (sets.length > 0 && done === sets.length) };
}

// Último registro de ese ejercicio y número de serie en un entreno anterior.
function previous(week, day, id, n) {
  const ord = order();
  const idx = ord.findIndex(([w, d]) => w === week && d === day);
  for (let i = idx - 1; i >= 0; i--) {
    const [w, d] = ord[i];
    const sets = logs[wkey(w, d)]?.sets;
    if (!sets) continue;
    const hit = Object.entries(sets).find(([k]) => k.split('|')[1] === id && +k.split('|')[2] === n)
      || Object.entries(sets).find(([k]) => k.split('|')[1] === id);
    if (hit) return { ...hit[1], where: `S${w} ${DAY_NAMES[d]}` };
  }
  return null;
}

function nextWorkout() {
  const ord = order();
  for (const [w, d] of ord) {
    const p = progress(w, d);
    if (!p.finished) return { week: w, day: d };
  }
  const last = ord.at(-1) || [1, 'lun'];
  return { week: last[0], day: last[1] };
}

// ---------- Sonido / vibración / pantalla ----------
let actx;
function unlockAudio() {
  if (!actx) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch {} }
  if (actx?.state === 'suspended') actx.resume();
}
function beep(times = 3) {
  if (!actx) return;
  for (let i = 0; i < times; i++) {
    const o = actx.createOscillator(), g = actx.createGain();
    o.frequency.value = 880; o.type = 'sine';
    const t = actx.currentTime + i * 0.35;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
    o.connect(g).connect(actx.destination); o.start(t); o.stop(t + 0.3);
  }
}
let wakeLock = null;
async function keepAwake() {
  try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => (wakeLock = null)); } } catch {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && state.view === 'workout') keepAwake(); });

// ---------- Estado de vista ----------
const state = { view: 'home', week: 1, day: 'lun', editKey: null };
const app = $('#app');

function go(view, extra = {}) { Object.assign(state, { view, editKey: null }, extra); saveView(); render(); window.scrollTo(0, 0); }

const VIEWS = {
  home: () => renderHome(), workout: () => renderWorkout(), history: () => renderHistory(),
  lib: () => renderLib(), ex: () => renderEx(), exedit: () => renderExEdit(),
  progress: () => renderProgress(), edit: () => renderEdit(),
};
const TAB_OF = { workout: 'train', edit: 'home', ex: 'lib', exedit: 'lib' };
function render() {
  state.week = Math.min(Math.max(1, state.week), prog.weeks.length);
  (VIEWS[state.view] || VIEWS.home)();
  renderTimer();
  const tab = TAB_OF[state.view] || state.view;
  document.querySelectorAll('.tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.view === tab));
}
const weekTabs = (attr) => `<div class="weeks" style="grid-template-columns:repeat(${Math.min(prog.weeks.length, 6)},1fr)">${prog.weeks.map((_, i) =>
  `<button class="${i + 1 === state.week ? 'on' : ''}" ${attr}="${i + 1}">S${i + 1}</button>`).join('')}</div>`;

// ---------- Inicio ----------
function renderHome() {
  const W = prog.weeks[state.week - 1];
  const wk = `s${state.week}`;
  const wd = weekly[wk] || {};
  const ini = weekly.inicio || {};
  const nw = nextWorkout();
  app.innerHTML = `
    <header class="top"><h1>Street Entreno</h1><button class="sm" id="editprog">✎ Rutina</button></header>
    ${weekTabs('data-week')}
    <p class="muted center">${esc(W.note)}</p>
    <div class="days">
      ${daysOf(state.week).map((d) => {
        const p = progress(state.week, d);
        const isNext = nw.week === state.week && nw.day === d;
        const exNames = [...new Set(W.days[d].flatMap((b) => b.ex.filter(exOf).map((id) => exOf(id).name.split(' (')[0])))];
        const pill = p.finished ? (p.closed && !p.done ? '✓ Hecho' : `✓ ${p.done}/${p.total}`) : `${p.done}/${p.total}`;
        return `<button class="day ${p.finished ? 'complete' : ''} ${isNext ? 'next' : ''}" data-day="${d}">
          <div class="row"><strong>${DAY_NAMES[d]}</strong><span class="pill">${pill}</span></div>
          <div class="bar"><i style="width:${p.total ? (p.done / p.total) * 100 : 0}%"></i></div>
          <small>${esc(exNames.join(' · '))}</small>
          ${isNext ? '<span class="tag">Siguiente</span>' : ''}
        </button>`;
      }).join('')}
    </div>
    <section class="card">
      <h2>Control semanal · S${state.week}</h2>
      <form id="inicio" class="grid2">
        <label>Peso inicio (kg)<input name="peso" inputmode="decimal" value="${esc(ini.peso)}"></label>
        <label>Cintura inicio (cm)<input name="cintura" inputmode="decimal" value="${esc(ini.cintura)}"></label>
      </form>
      <form id="weekly" class="grid2">
        <label>Fecha<input name="fecha" type="date" value="${esc(wd.fecha)}"></label>
        <label>Peso medio (kg)<input name="peso" inputmode="decimal" value="${esc(wd.peso)}"></label>
        <label>Cintura ombligo (cm)<input name="cintura" inputmode="decimal" value="${esc(wd.cintura)}"></label>
        <label>Spinning (días)<input name="spinning" inputmode="numeric" value="${esc(wd.spinning)}"></label>
        <label>Sueño (h)<input name="sueno" inputmode="decimal" value="${esc(wd.sueno)}"></label>
        <label class="full">Molestias / Notas<textarea name="notas" rows="2">${esc(wd.notas)}</textarea></label>
      </form>
    </section>`;
  $('#editprog').onclick = () => go('edit', { eday: null });
  app.querySelectorAll('[data-week]').forEach((b) => (b.onclick = () => { state.week = +b.dataset.week; render(); }));
  app.querySelectorAll('[data-day]').forEach((b) => (b.onclick = () => { unlockAudio(); go('workout', { day: b.dataset.day }); }));
  $('#inicio').oninput = (e) => { weekly.inicio = { ...(weekly.inicio || {}), [e.target.name]: e.target.value }; saveWeekly(); };
  $('#weekly').oninput = (e) => { weekly[wk] = { ...(weekly[wk] || {}), [e.target.name]: e.target.value }; saveWeekly(); };
}

// ---------- Entreno ----------
function renderWorkout() {
  keepAwake();
  const { week, day } = state;
  const k = wkey(week, day);
  const log = (logs[k] ||= { date: today(), sets: {} });
  const sets = flatSets(week, day);
  const cur = state.editKey ? sets.find((s) => s.key === state.editKey) : log.closed ? null : sets.find((s) => !log.sets[s.key]);
  const p = progress(week, day);

  let form = '';
  if (cur) {
    const saved = log.sets[cur.key];
    const prev = previous(week, day, cur.id, cur.n);
    // Arrastra el peso de la serie anterior de hoy si existe; si no, el del último entreno.
    const prevToday = cur.n > 1 ? log.sets[`${cur.session}|${cur.id}|${cur.n - 1}`] : null;
    const d = !saved && draft && draft.wkey === k && draft.key === cur.key ? draft : null;
    // Prerrelleno: lo que pide el ejercicio (reps objetivo y carga objetivo). El RIR lo pones tú.
    const target = cur.ex.load != null ? fmtKg(cur.ex.load, cur.ex.bw) : null;
    const v = saved || d || { peso: prevToday?.peso ?? target ?? prev?.peso ?? '', reps: String(parseInt(cur.ex.reps, 10) || ''), rir: '', notas: '' };
    const pv = kgOf(v.peso), sign = pv < 0 ? '-' : '+';
    const nextIdx = sets.indexOf(cur) + 1;
    const after = sets[nextIdx];
    form = `
      <section class="card current">
        <div class="row"><span class="pill">${esc(cur.session)}</span><span class="muted">Serie ${cur.n}/${cur.ex.sets}</span></div>
        <h2 class="exname" data-info="${esc(cur.id)}">${esc(cur.ex.name)} <span class="info">ⓘ</span></h2>
        <div class="targets ${target ? 'three' : ''}">
          <div><b>${esc(cur.ex.reps)}</b><small>reps obj.</small></div>
          ${target ? `<div><b>${esc(target)}</b><small>${!cur.ex.bw ? 'peso' : cur.ex.load < 0 ? 'asistencia' : 'lastre'} obj.</small></div>` : ''}
          <div><b>${esc(restL(cur.ex))}</b><small>descanso</small></div>
        </div>
        ${prev ? `<p class="prev">Última vez (${esc(prev.where)}): <b>${esc(prev.peso || '—')}</b> × <b>${esc(prev.reps || '—')}</b> · RIR ${esc(prev.rir || '—')}</p>` : ''}
        <form id="setform">
          <label>${cur.ex.bw ? 'Lastre / Asistencia' : 'Peso'}
            <div class="pesorow">
              <button type="button" class="step" data-step="-2.5">−</button>
              <div class="kgin"><input name="peso" inputmode="decimal" value="${pv == null ? '' : fmtN(Math.abs(pv))}" placeholder="0" autocomplete="off"><span>kg</span></div>
              <button type="button" class="step" data-step="2.5">+</button>
            </div>
          </label>
          ${cur.ex.bw ? `<div class="chips two">${[['+', 'Lastre'], ['-', 'Asistencia']].map(([sg, t]) => `<button type="button" class="chip sm ${sign === sg ? 'on' : ''}" data-sign="${sg}">${t}</button>`).join('')}</div>` : ''}
          <input type="hidden" name="sign" value="${sign}">
          <label>Reps hechas
            <div class="pesorow">
              <button type="button" class="step" data-rstep="-1">−</button>
              <input name="reps" inputmode="numeric" value="${esc(v.reps)}" placeholder="${esc(cur.ex.reps)}">
              <button type="button" class="step" data-rstep="1">+</button>
            </div>
          </label>
          <div class="lbl">RIR</div>
          <div class="chips">${['3+', '2', '1', '0'].map((r) => `<button type="button" class="chip ${v.rir === r ? 'on' : ''}" data-rir="${r}">${r}</button>`).join('')}</div>
          <input type="hidden" name="rir" value="${esc(v.rir)}">
          <label>Notas<input name="notas" value="${esc(v.notas)}" autocomplete="off"></label>
          ${saved ? `<label>Descanso tras serie (s)<input name="rest" inputmode="numeric" value="${esc(saved.rest ?? '')}"></label>` : ''}
          <button class="primary big" type="submit">${saved ? 'Guardar cambios' : '✓ Serie hecha'}</button>
          ${saved ? '<button type="button" class="ghost" id="canceledit">Cancelar</button><button type="button" class="ghost dangertxt" id="delset">Borrar esta serie</button>' : ''}
          ${!saved && after ? `<p class="muted small center">Después: ${esc(after.ex.name)} · serie ${after.n}${after.session !== cur.session ? ` (${esc(after.session)})` : ''}</p>` : ''}
        </form>
      </section>`;
  } else {
    const partial = log.closed && p.done < p.total;
    form = `<section class="card done-card"><h2>${partial ? '✓ Entreno finalizado' : '🎉 Entreno completado'}</h2>
      <p class="muted">${DAY_NAMES[day]} · Semana ${week}${partial ? ` · ${p.done ? `${p.done}/${p.total} series registradas` : 'sin series registradas'}` : ''}</p>
      ${log.closed ? '<button class="ghost" id="reopen">Reabrir entreno</button>' : ''}</section>`;
  }

  let lastSession = '', lastEx = '';
  const list = sets.map((s) => {
    const d = log.sets[s.key];
    let head = '';
    if (s.session !== lastSession) { head += `<h3 class="sess">${esc(s.session)}</h3>`; lastSession = s.session; lastEx = ''; }
    if (s.id !== lastEx) { head += `<div class="exhead">${esc(s.ex.name)} <small>${esc(s.ex.reps)} · ${esc(restL(s.ex))}</small></div>`; lastEx = s.id; }
    const isCur = cur && s.key === cur.key;
    return `${head}<button class="setrow ${d ? 'done' : ''} ${isCur ? 'cur' : ''}" data-key="${esc(s.key)}" ${d ? '' : 'disabled'}>
      <span>${s.n}/${s.ex.sets}</span>
      <span>${d ? esc(d.peso || '—') : ''}</span>
      <span>${d ? `${esc(d.reps || '—')} reps` : ''}</span>
      <span>${d ? `RIR ${esc(d.rir || '—')}` : ''}</span>
      <span>${d?.rest != null ? fmtRest(d.rest) : ''}</span>
    </button>`;
  }).join('');

  app.innerHTML = `
    <header class="top"><button class="back" id="back">‹</button><div><h1>${DAY_NAMES[day]} · S${week}</h1>
      <label class="datein">📅 <input type="date" id="wdate" value="${esc(log.date)}" aria-label="Fecha del entreno"><span class="muted small">cambiar</span></label></div><span class="pill">${p.done}/${p.total}</span></header>
    ${form}
    <section class="card list">${list}<p class="muted small">Toca una serie hecha para editarla.</p></section>
    ${p.finished ? '' : `<button class="finish" id="finish">✓ ${p.done ? 'Finalizar entreno' : 'Marcar como hecho (sin registrar)'}</button>`}
    ${p.done || log.closed ? '<button class="dangerbtn wide" id="delwk">Borrar entreno de este día</button>' : ''}`;

  $('#back').onclick = () => go('home');
  $('#finish')?.addEventListener('click', () => {
    const msg = p.done ? `Quedan ${p.total - p.done} series sin registrar. ¿Dar el entreno por finalizado?` : '¿Marcar este día como hecho sin registrar series?';
    if (!confirm(msg)) return;
    log.closed = true;
    if (timer?.wkey === k) { timer = null; saveTimer(); }
    if (draft?.wkey === k) { draft = null; saveDraft(); }
    saveLogs(); toast('Entreno finalizado'); go('home');
  });
  $('#reopen')?.addEventListener('click', () => { delete log.closed; saveLogs(); render(); });
  // Borra lo registrado ese día (series y "finalizado"); la rutina no cambia.
  $('#delwk')?.addEventListener('click', () => {
    if (!confirm(`¿Borrar el entreno del ${DAY_NAMES[day].toLowerCase()} (S${week})? Se eliminan sus ${p.done} series registradas y queda como pendiente. No se puede deshacer.`)) return;
    delete logs[k];
    if (timer?.wkey === k) { timer = null; saveTimer(); }
    if (draft?.wkey === k) { draft = null; saveDraft(); }
    saveLogs(); toast('Entreno borrado'); go('home');
  });
  $('#delset')?.addEventListener('click', () => {
    if (!confirm('¿Borrar esta serie?')) return;
    delete log.sets[state.editKey];
    if (timer?.setKey === state.editKey && timer.wkey === k) { timer = null; saveTimer(); }
    saveLogs(); state.editKey = null; render();
  });
  app.querySelectorAll('[data-info]').forEach((b) => (b.onclick = () => go('ex', { exId: b.dataset.info, back: 'workout' })));
  // iOS dispara "input" al mover la rueda y "change" al cerrar: se escuchan ambos.
  const setDate = (e) => { const v = e.target.value; if (!v || v === log.date) return; log.date = v; saveLogs(); toast(`Fecha: ${v.split('-').reverse().join('/')}`); };
  $('#wdate').addEventListener('input', setDate);
  $('#wdate').addEventListener('change', setDate);
  app.querySelectorAll('.setrow.done').forEach((b) => (b.onclick = () => { state.editKey = b.dataset.key; render(); window.scrollTo(0, 0); }));
  const f = $('#setform');
  if (!f) return;
  $('#canceledit')?.addEventListener('click', () => { state.editKey = null; render(); });
  f.querySelectorAll('[data-rir]').forEach((b) => (b.onclick = () => {
    f.rir.value = b.dataset.rir;
    f.querySelectorAll('[data-rir]').forEach((x) => x.classList.toggle('on', x === b));
  }));
  f.querySelectorAll('[data-rstep]').forEach((b) => (b.onclick = () => {
    // Vacío: el primer toque pone el objetivo (mínimo del rango).
    if (f.reps.value === '') { f.reps.value = parseInt(cur.ex.reps, 10) || 0; return; }
    f.reps.value = Math.max(0, (parseInt(f.reps.value, 10) || 0) + +b.dataset.rstep);
  }));
  // Peso: número sin signo + selector Lastre/Asistencia; se guarda como "+15 kg" / "-10 kg" / "12,5 kg".
  const num = () => { const x = parseFloat(f.peso.value.replace(',', '.')); return Number.isFinite(x) ? Math.abs(x) : null; };
  const pesoVal = () => { const a = num(); return a == null ? '' : fmtKg((f.sign.value === '-' ? -1 : 1) * a, cur.ex.bw); };
  const setSign = (sg) => { f.sign.value = sg; f.querySelectorAll('[data-sign]').forEach((x) => x.classList.toggle('on', x.dataset.sign === sg)); };
  f.querySelectorAll('[data-sign]').forEach((b) => (b.onclick = () => setSign(b.dataset.sign)));
  f.querySelectorAll('[data-step]').forEach((b) => (b.onclick = () => {
    const n = Math.round(((f.sign.value === '-' ? -1 : 1) * (num() ?? 0) + +b.dataset.step) * 10) / 10;
    if (cur.ex.bw) { if (n !== 0) setSign(n < 0 ? '-' : '+'); f.peso.value = fmtN(Math.abs(n)); }
    else f.peso.value = fmtN(Math.max(0, n));
  }));
  // Guarda lo que vas escribiendo para no perderlo si se cierra la app antes de "Serie hecha".
  const keepDraft = () => {
    if (log.sets[cur.key]) return;
    draft = { wkey: k, key: cur.key, peso: pesoVal(), reps: f.reps.value, rir: f.rir.value, notas: f.notas.value };
    saveDraft();
  };
  f.addEventListener('input', keepDraft);
  f.addEventListener('click', () => setTimeout(keepDraft));
  f.onsubmit = (e) => {
    e.preventDefault();
    unlockAudio();
    const prevSaved = log.sets[cur.key];
    const rec = { peso: pesoVal(), reps: f.reps.value.trim(), rir: f.rir.value, notas: f.notas.value.trim(), ts: prevSaved?.ts ?? Date.now() };
    if (prevSaved) {
      rec.rest = f.rest?.value === '' ? null : +f.rest.value;
      log.sets[cur.key] = rec; saveLogs(); state.editKey = null; render(); return;
    }
    log.sets[cur.key] = rec;
    draft = null; saveDraft();
    if (!log.date) log.date = today();
    saveLogs();
    const idx = sets.indexOf(cur);
    const nxt = sets[idx + 1];
    if (nxt && nxt.session === cur.session) {
      // Descanso: el objetivo del ejercicio actual (también al cambiar de ejercicio).
      startTimer(cur.ex.rest, cur.key, k, nxt.id !== cur.id ? `Siguiente: ${nxt.ex.name}` : `Serie ${nxt.n}/${nxt.ex.sets}`);
    }
    render();
    window.scrollTo(0, 0);
  };
}

// ---------- Temporizador ----------
let tick = null, alerted = false, notifyTO = null;
// Segundos de descanso transcurridos; en pausa se congela en el momento de pausar.
const elapsedOf = (t) => ((t.pausedAt ?? Date.now()) - t.start) / 1000;
function togglePause() {
  if (!timer) return;
  if (timer.pausedAt) { timer.start += Date.now() - timer.pausedAt; timer.pausedAt = null; }
  else timer.pausedAt = Date.now();
  saveTimer(); scheduleNotify();
}
function startTimer(dur, setKey, wk, next) {
  timer = { start: Date.now(), dur, setKey, wkey: wk, next };
  alerted = false; saveTimer(); scheduleNotify();
}
function stopTimer(auto = false) {
  if (!timer) return;
  const set = logs[timer.wkey]?.sets?.[timer.setKey];
  // Si termina solo, el descanso es el objetivo (puede que la app estuviera en segundo plano).
  if (set) { set.rest = auto === true ? Math.round(timer.dur) : Math.round(elapsedOf(timer)); saveLogs(); }
  timer = null; saveTimer(); clearTimeout(notifyTO);
  render();
}
function scheduleNotify() {
  clearTimeout(notifyTO);
  if (!timer || timer.pausedAt || !('Notification' in window) || Notification.permission !== 'granted') return;
  const ms = timer.start + timer.dur * 1000 - Date.now();
  if (ms <= 0) return;
  notifyTO = setTimeout(async () => {
    if (document.visibilityState === 'visible') return;
    const reg = await navigator.serviceWorker?.getRegistration();
    reg?.showNotification('Descanso terminado', { body: timer?.next || 'Siguiente serie', tag: 'rest', vibrate: [300, 100, 300], renotify: true });
  }, ms);
}

function renderTimer() {
  let el = $('#timer');
  if (!timer) { el?.remove(); clearInterval(tick); tick = null; return; }
  if (!el) {
    el = document.createElement('div'); el.id = 'timer';
    el.innerHTML = `
      <div class="tlabel">Descanso</div>
      <div class="tbig" id="tbig"></div>
      <div class="tring"><i id="tfill"></i></div>
      <div class="tnext" id="tnext"></div>
      <div class="tbtns">
        <button id="tminus">−30 s</button>
        <button id="tpause">Pausa</button>
        <button id="tplus">+30 s</button>
      </div>
      <button class="primary big" id="tskip">Empezar serie</button>
      <button class="ghost" id="tmin">Ocultar</button>`;
    document.body.appendChild(el);
    $('#tminus').onclick = () => { timer.dur = Math.max(0, timer.dur - 30); alerted = false; saveTimer(); scheduleNotify(); upd(); };
    $('#tplus').onclick = () => { timer.dur += 30; alerted = false; saveTimer(); scheduleNotify(); upd(); };
    $('#tpause').onclick = () => { togglePause(); upd(); };
    $('#tskip').onclick = stopTimer;
    $('#tmin').onclick = () => el.classList.toggle('mini');
    el.addEventListener('click', (e) => { if (el.classList.contains('mini') && e.target === el) el.classList.remove('mini'); });
  }
  $('#tnext').textContent = timer.next || '';
  const upd = () => {
    if (!timer) return;
    const elapsed = elapsedOf(timer);
    const left = timer.dur - elapsed;
    const over = left <= 0;
    $('#tbig').textContent = fmt(Math.max(0, left));
    $('#tfill').style.width = `${Math.min(100, (elapsed / Math.max(1, timer.dur)) * 100)}%`;
    el.classList.toggle('over', over);
    el.classList.toggle('paused', !!timer.pausedAt);
    $('#tpause').textContent = timer.pausedAt ? '▶ Seguir' : '❚❚ Pausa';
    $('#tmin').textContent = el.classList.contains('mini') ? '' : 'Ocultar';
    // Al acabar el descanso: aviso y directo a la siguiente serie (sin contador negativo).
    if (over && !timer.pausedAt) {
      if (!alerted) { navigator.vibrate?.([400, 150, 400, 150, 400]); beep(3); }
      alerted = true;
      stopTimer(true);
      toast('¡A por la siguiente serie!');
    }
  };
  upd();
  if (!tick) tick = setInterval(upd, 250);
}

// ---------- Historial / exportar ----------
function renderHistory() {
  const rows = [];
  for (const [w, d] of order()) {
    const l = logs[wkey(w, d)];
    const n = l ? Object.keys(l.sets).length : 0;
    if (n || l?.closed) rows.push({ w, d, l, n, total: progress(w, d).total });
  }
  app.innerHTML = `
    <header class="top"><h1>Historial</h1></header>
    <section class="card">
      ${rows.length ? rows.map((r) => `<button class="hist" data-w="${r.w}" data-d="${r.d}">
        <strong>S${r.w} · ${DAY_NAMES[r.d]}</strong><span class="muted">${esc(r.l.date || '')}</span><span class="pill">${r.l.closed && !r.n ? '✓ Sin registrar' : `${r.l.closed || r.n === r.total ? '✓ ' : ''}${r.n}/${r.total}`}</span></button>`).join('')
        : '<p class="muted">Aún no hay series registradas.</p>'}
    </section>
    <section class="card">
      <h2>Exportar</h2>
      <p class="muted small">CSV con las mismas columnas que tu registro (una línea por serie) para revisión.</p>
      <button class="primary" id="csv">Descargar CSV</button>
      <button id="md">Copiar tabla Markdown</button>
      <h2>Copia de seguridad</h2>
      <button id="bk">Descargar copia (JSON)</button>
      <label class="filebtn">Restaurar copia<input type="file" id="restore" accept="application/json,.json"></label>
      <h2>Avisos</h2>
      <p class="muted small">Notificación cuando acabe el descanso con la app en segundo plano (Android; en iPhone solo si está instalada en inicio, iOS 16.4+).</p>
      <button id="notif">${'Notification' in window && Notification.permission === 'granted' ? 'Avisos activados ✓' : 'Activar avisos'}</button>
      <h2 class="danger">Zona peligrosa</h2>
      <button class="dangerbtn" id="wipe">Borrar todos los datos</button>
    </section>`;
  app.querySelectorAll('.hist').forEach((b) => (b.onclick = () => go('workout', { week: +b.dataset.w, day: b.dataset.d })));
  $('#csv').onclick = () => download(`entreno-${today()}.csv`, toCSV(), 'text/csv');
  $('#md').onclick = async () => { try { await navigator.clipboard.writeText(toMarkdown()); toast('Tabla copiada'); } catch { download(`entreno-${today()}.md`, toMarkdown(), 'text/markdown'); } };
  $('#bk').onclick = () => download(`entreno-backup-${today()}.json`, JSON.stringify({ logs, weekly, prog }, null, 2), 'application/json');
  $('#restore').onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!data.logs) throw new Error();
      if (!confirm('Esto reemplaza los datos actuales. ¿Continuar?')) return;
      logs = data.logs; weekly = data.weekly || {}; if (data.prog) { prog = mergeProg(data.prog); saveProg(); } saveLogs(); saveWeekly(); toast('Copia restaurada'); render();
    } catch { alert('Archivo no válido'); }
  };
  $('#notif').onclick = async () => {
    if (!('Notification' in window)) return alert('Este navegador no permite notificaciones. Instala la app en la pantalla de inicio.');
    await Notification.requestPermission(); render();
  };
  $('#wipe').onclick = () => {
    if (confirm('¿Borrar TODAS las series y el control semanal? No se puede deshacer.')) {
      logs = {}; weekly = {}; timer = null; saveLogs(); saveWeekly(); saveTimer(); render();
    }
  };
}

function exportRows() {
  const out = [];
  for (const [w, d] of order()) {
    const l = logs[wkey(w, d)];
    if (!l || !Object.keys(l.sets).length) continue;
    flatSets(w, d).forEach((s) => {
      const r = l.sets[s.key];
      if (!r) return;
      out.push([`S${w}`, DAY_NAMES[d], l.date || '', s.session, s.ex.name, `${s.n}/${s.ex.sets}`, s.ex.reps,
        r.peso, r.reps, r.rir, fmtRest(r.rest), restL(s.ex), r.notas]);
    });
  }
  return out;
}
const HEAD = ['Semana', 'Día', 'Fecha', 'Sesión', 'Ejercicio', 'Serie', 'Reps obj.', 'Peso / Asist.', 'Reps hechas', 'RIR', 'Tiempo descanso', 'Desc. obj.', 'Notas'];
function toCSV() {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [HEAD, ...exportRows()].map((r) => r.map(q).join(';'));
  const wk = ['Inicio', 'S1', 'S2', 'S3', 'S4'].map((s) => {
    const x = weekly[s === 'Inicio' ? 'inicio' : s.toLowerCase()] || {};
    return [s, x.fecha, x.peso, x.cintura, x.spinning, x.sueno, x.notas].map(q).join(';');
  });
  return '﻿' + lines.join('\n') + '\n\n' + ['Semana', 'Fecha', 'Peso medio (kg)', 'Cintura ombligo (cm)', 'Spinning (días)', 'Sueño (h)', 'Molestias / Notas'].map(q).join(';') + '\n' + wk.join('\n');
}
function toMarkdown() {
  const cell = (v) => String(v ?? '').replace(/\|/g, '/');
  const wk = ['inicio', 's1', 's2', 's3', 's4'].map((s) => {
    const x = weekly[s] || {};
    return `| ${s === 'inicio' ? 'Inicio' : s.toUpperCase()} | ${cell(x.fecha)} | ${cell(x.peso)} | ${cell(x.cintura)} | ${cell(x.spinning)} | ${cell(x.sueno)} | ${cell(x.notas)} |`;
  });
  return [
    '## Control Semanal', '',
    '| Semana | Fecha | Peso medio (kg) | Cintura ombligo (cm) | Spinning (días) | Sueño (h) | Molestias / Notas |',
    '| :--- | :--- | :--- | :--- | :--- | :--- | :--- |', ...wk, '',
    '## Series', '',
    `| ${HEAD.join(' | ')} |`, `| ${HEAD.map(() => ':---').join(' | ')} |`,
    ...exportRows().map((r) => `| ${r.map(cell).join(' | ')} |`),
  ].join('\n');
}
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function toast(msg) {
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), 1800);
}

// ---------- Datos por ejercicio ----------
// Sesiones en las que aparece un ejercicio, en orden de la rutina.
function exHistory(id) {
  const out = [];
  for (const [w, d] of order()) {
    const l = logs[wkey(w, d)];
    if (!l) continue;
    const sets = Object.entries(l.sets).filter(([k]) => k.split('|')[1] === id)
      .map(([k, r]) => ({ ...r, n: +k.split('|')[2] })).sort((a, b) => a.n - b.n);
    if (sets.length) out.push({ date: l.date || '', where: `S${w} ${DAY_NAMES[d].slice(0, 3)}`, sets });
  }
  return out;
}
// Peso corporal más reciente del control semanal (para el 1RM de ejercicios con peso corporal).
function bodyWeight() {
  for (let i = prog.weeks.length; i >= 1; i--) { const k = kgOf(weekly[`s${i}`]?.peso); if (k) return k; }
  return kgOf(weekly.inicio?.peso);
}
// 1RM estimado (Epley). Con peso corporal: (tu peso + lastre/asistencia).
function e1rm(e, s) {
  const r = repsOf(s.reps), k = kgOf(s.peso) ?? 0;
  if (!r) return 0;
  const bw = e.bw ? bodyWeight() : 0;
  if (e.bw && !bw) return 0;
  const load = (bw || 0) + k;
  return load > 0 ? load * (1 + r / 30) : 0;
}
function records(id) {
  const e = exOf(id), H = exHistory(id);
  const all = H.flatMap((h) => h.sets);
  if (!all.length) return null;
  let top = null, maxR = null, best = 0, restSum = 0, restN = 0;
  for (const s of all) {
    const k = kgOf(s.peso) ?? -Infinity, r = repsOf(s.reps);
    if (!top || k > top.k || (k === top.k && r > top.r)) top = { k, r, s };
    if (!maxR || r > maxR.r) maxR = { r, s };
    best = Math.max(best, e1rm(e, s));
    if (s.rest != null) { restSum += s.rest; restN++; }
  }
  return { H, top, maxR, best, sets: all.length, restAvg: restN ? restSum / restN : null };
}
const setTxt = (s) => `${s.peso || '—'} × ${s.reps || '—'}`;
function usedIn(id) {
  const out = [];
  prog.weeks.forEach((W, i) => daysOf(i + 1).forEach((d) => { if (W.days[d].some((b) => b.ex.includes(id))) out.push(`S${i + 1} ${DAY_NAMES[d].slice(0, 3)}`); }));
  return out;
}

function spark(vals, labels, unit) {
  if (vals.length < 2) return '<p class="muted small">La gráfica aparece a partir de 2 sesiones.</p>';
  const W = 320, H = 90, p = 8;
  const min = Math.min(...vals), max = Math.max(...vals), span = max - min || 1;
  const pts = vals.map((v, i) => [p + (i * (W - 2 * p)) / (vals.length - 1), H - p - ((v - min) / span) * (H - 2 * p)]);
  return `<svg viewBox="0 0 ${W} ${H}" class="spark" preserveAspectRatio="none">
    <polyline points="${pts.map((x) => x.map((n) => n.toFixed(1)).join(',')).join(' ')}"/>
    ${pts.map(([x, y], i) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.5"><title>${esc(labels[i])}: ${fmtN(vals[i])}${unit}</title></circle>`).join('')}
  </svg>
  <div class="row small muted"><span>${esc(labels[0])}</span><span>mín ${fmtN(min)}${unit} · máx ${fmtN(max)}${unit}</span><span>${esc(labels.at(-1))}</span></div>`;
}

// ---------- Biblioteca de ejercicios ----------
function renderLib() {
  app.innerHTML = `
    <header class="top"><h1>Ejercicios</h1><button class="sm" id="newex">＋ Nuevo</button></header>
    <input id="q" type="search" placeholder="Buscar ejercicio o músculo" value="${esc(state.q || '')}" autocomplete="off">
    <div class="chips scroll">${['', ...MUSCLES].map((g) => `<button class="chip sm ${(state.group || '') === g ? 'on' : ''}" data-g="${esc(g)}">${g || 'Todos'}</button>`).join('')}</div>
    <div id="liblist"></div>`;
  const list = () => {
    const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const q = norm((state.q || '').trim()), g = state.group || '';
    const ids = Object.keys(prog.ex).filter((id) => {
      const e = prog.ex[id];
      return (!g || (e.group || 'Otros') === g) && (!q || norm(`${e.name} ${e.group || ''} ${e.muscles || ''}`).includes(q));
    }).sort((a, b) => prog.ex[a].name.localeCompare(prog.ex[b].name, 'es'));
    const groups = MUSCLES.filter((m) => ids.some((id) => (prog.ex[id].group || 'Otros') === m));
    $('#liblist').innerHTML = groups.map((m) => `<h3 class="sess">${m}</h3>${ids.filter((id) => (prog.ex[id].group || 'Otros') === m).map((id) => {
      const e = prog.ex[id], r = records(id), used = usedIn(id).length;
      return `<button class="exrow" data-ex="${esc(id)}"><span><b>${esc(e.name)}</b><small>${esc(e.muscles || '')}</small></span>
        <span class="right">${r ? `<b>${esc(setTxt(r.top.s))}</b>` : ''}${used ? '<small class="ok">En rutina</small>' : ''}</span></button>`;
    }).join('')}`).join('') || '<p class="muted">Sin resultados.</p>';
    $('#liblist').querySelectorAll('[data-ex]').forEach((b) => (b.onclick = () => go('ex', { exId: b.dataset.ex, back: 'lib' })));
  };
  list();
  $('#q').oninput = (e) => { state.q = e.target.value; list(); };
  app.querySelectorAll('[data-g]').forEach((b) => (b.onclick = () => { state.group = b.dataset.g; render(); }));
  $('#newex').onclick = () => go('exedit', { exId: null });
}

function renderEx() {
  const id = state.exId, e = exOf(id);
  if (!e) return go('lib');
  const r = records(id), used = usedIn(id);
  const H = r?.H || [];
  const lblOf = (h) => (h.date ? h.date.slice(5).split('-').reverse().join('/') : h.where);
  const Hk = H.filter((h) => h.sets.some((s) => kgOf(s.peso) != null));
  const withKg = Hk.some((h) => h.sets.some((s) => kgOf(s.peso)));
  const topKg = Hk.map((h) => Math.max(...h.sets.map((s) => kgOf(s.peso)).filter((k) => k != null)));
  const reps = H.map((h) => h.sets.reduce((a, s) => a + repsOf(s.reps), 0));
  const lbl = H.map(lblOf);
  app.innerHTML = `
    <header class="top"><button class="back" id="back">‹</button><div><h1>${esc(e.name)}</h1>
      <span class="muted small">${esc(e.group || 'Otros')}${e.muscles ? ` · ${esc(e.muscles)}` : ''}</span></div>
      <button class="sm" id="editex">Editar</button></header>
    <section class="card">
      <div class="targets three">
        <div><b>${e.sets}</b><small>series</small></div>
        <div><b>${esc(e.reps)}</b><small>reps obj.</small></div>
        <div><b>${esc(restL(e))}</b><small>descanso</small></div>
      </div>
      ${e.load != null ? `<p class="muted small center">Carga objetivo: <b>${esc(fmtKg(e.load, e.bw))}</b>${e.bw ? (e.load < 0 ? ' (asistencia)' : e.load > 0 ? ' (lastre)' : '') : ''}</p>` : ''}
      ${e.desc ? `<p>${esc(e.desc)}</p>` : ''}
      ${e.cues?.length ? `<div class="lbl">Técnica</div><ul class="cues">${e.cues.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}
      ${e.easier || e.harder ? `<div class="grid2 prog">
        <div><small>Más fácil</small>${esc(e.easier || '—')}</div><div><small>Más difícil</small>${esc(e.harder || '—')}</div></div>` : ''}
      <p class="muted small">${used.length ? `En la rutina: ${esc(used.join(' · '))}` : 'No está en tu rutina.'}</p>
    </section>
    <section class="card">
      <h2>Tus récords</h2>
      ${r ? `<div class="tiles">
        <div><b>${esc(setTxt(r.top.s))}</b><small>mejor serie</small></div>
        <div><b>${r.maxR.r}</b><small>máx. reps</small></div>
        <div><b>${r.best ? `${Math.round(r.best)} kg` : '—'}</b><small>1RM estimado</small></div>
        <div><b>${r.restAvg != null ? fmtRest(Math.round(r.restAvg)) : '—'}</b><small>descanso medio</small></div>
      </div>
      ${e.bw && !bodyWeight() ? '<p class="muted small">Pon tu peso en Inicio · Control semanal para calcular el 1RM.</p>' : ''}
      ${withKg ? `<div class="lbl">Peso / asistencia por sesión (máx.)</div>${spark(topKg, Hk.map(lblOf), ' kg')}` : ''}
      <div class="lbl">Reps totales por sesión</div>${spark(reps, lbl, '')}
      <div class="lbl">Últimas sesiones</div>
      ${H.slice(-6).reverse().map((h) => `<div class="hrow"><span>${esc(h.date || h.where)}</span><span>${h.sets.map((s) => esc(setTxt(s))).join(' · ')}</span></div>`).join('')}`
      : '<p class="muted">Aún no has registrado series de este ejercicio.</p>'}
    </section>`;
  $('#back').onclick = () => go(state.back === 'workout' ? 'workout' : state.back === 'progress' ? 'progress' : 'lib');
  $('#editex').onclick = () => go('exedit', { exId: id });
}

function renderExEdit() {
  const id = state.exId, isNew = !id || !exOf(id);
  const e = isNew ? { name: '', group: 'Espalda', muscles: '', sets: 3, reps: '8-12', rest: 90, bw: true, desc: '', cues: [], easier: '', harder: '' } : exOf(id);
  app.innerHTML = `
    <header class="top"><button class="back" id="back">‹</button><div><h1>${isNew ? 'Nuevo ejercicio' : 'Editar ejercicio'}</h1></div></header>
    <form id="exf" class="card">
      <label>Nombre<input name="name" value="${esc(e.name)}" required autocomplete="off"></label>
      <div class="grid2">
        <label>Grupo<select name="group">${MUSCLES.map((m) => `<option ${m === (e.group || 'Otros') ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
        <label>Músculos<input name="muscles" value="${esc(e.muscles || '')}" autocomplete="off"></label>
        <label>Series<input name="sets" inputmode="numeric" value="${e.sets}"></label>
        <label>Reps objetivo<input name="reps" value="${esc(e.reps)}" placeholder="8-12" autocomplete="off"></label>
        <label>Descanso (s)<input name="rest" inputmode="numeric" value="${e.rest}"></label>
        <label>Carga objetivo (kg)<input name="load" value="${e.load == null ? '' : esc(fmtKg(e.load, e.bw))}" placeholder="+20 lastre · -10 asist." autocomplete="off"></label>
        <label class="check"><input type="checkbox" name="bw" ${e.bw ? 'checked' : ''}> Peso corporal</label>
      </div>
      <label>Descripción<textarea name="desc" rows="3">${esc(e.desc || '')}</textarea></label>
      <label>Técnica (una por línea)<textarea name="cues" rows="4">${esc((e.cues || []).join('\n'))}</textarea></label>
      <div class="grid2">
        <label>Más fácil<input name="easier" value="${esc(e.easier || '')}" autocomplete="off"></label>
        <label>Más difícil<input name="harder" value="${esc(e.harder || '')}" autocomplete="off"></label>
      </div>
      <button class="primary big" type="submit">Guardar</button>
      ${isNew ? '' : '<button type="button" class="dangerbtn wide" id="delex">Borrar ejercicio</button>'}
    </form>`;
  $('#back').onclick = () => go(isNew ? 'lib' : 'ex', { exId: id });
  const f = $('#exf');
  f.onsubmit = (ev) => {
    ev.preventDefault();
    const name = f.name.value.trim();
    if (!name) return;
    const rest = Math.max(0, parseInt(f.rest.value, 10) || 0);
    const rec = {
      ...(isNew ? {} : e), name, group: f.group.value, muscles: f.muscles.value.trim(),
      sets: Math.min(20, Math.max(1, parseInt(f.sets.value, 10) || 1)), reps: f.reps.value.trim() || '—', rest, bw: f.bw.checked,
      desc: f.desc.value.trim(), cues: f.cues.value.split('\n').map((x) => x.trim()).filter(Boolean),
      easier: f.easier.value.trim(), harder: f.harder.value.trim(),
    };
    const load = kgOf(f.load.value);
    if (load == null) delete rec.load; else rec.load = f.bw.checked ? load : Math.abs(load);
    if (rest !== e.rest) delete rec.restLabel; // la etiqueta de rango ya no corresponde
    const nid = isNew ? `c${Date.now().toString(36)}` : id;
    prog.ex[nid] = rec; saveProg(); toast('Guardado');
    go('ex', { exId: nid });
  };
  $('#delex')?.addEventListener('click', () => {
    const used = usedIn(id);
    if (used.length) return alert(`Está en la rutina (${used.join(', ')}). Quítalo antes desde Inicio · ✎ Rutina.`);
    if (!confirm(`¿Borrar "${e.name}" de la biblioteca? Las series ya registradas se conservan.`)) return;
    delete prog.ex[id]; saveProg(); go('lib');
  });
}

// ---------- Progreso ----------
const mondayOf = (ds) => { const d = new Date(`${ds}T12:00`); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
function streakWeeks() {
  const weeks = new Set(Object.values(logs).filter((l) => l.date && Object.keys(l.sets || {}).length).map((l) => mondayOf(l.date)));
  if (!weeks.size) return 0;
  let cur = mondayOf(today());
  const back = (ds) => { const d = new Date(`${ds}T12:00`); d.setDate(d.getDate() - 7); return d.toISOString().slice(0, 10); };
  if (!weeks.has(cur)) cur = back(cur); // la semana en curso aún puede estar vacía
  let n = 0;
  while (weeks.has(cur)) { n++; cur = back(cur); }
  return n;
}
function renderProgress() {
  let sessions = 0, sets = 0, reps = 0, restDiff = 0, restN = 0;
  const perWeek = prog.weeks.map(() => ({ done: 0, total: 0 }));
  for (const [w, d] of order()) {
    const p = progress(w, d);
    perWeek[w - 1].done += p.done; perWeek[w - 1].total += p.total;
    const l = logs[wkey(w, d)];
    if (!l || !Object.keys(l.sets).length) continue;
    sessions++;
    for (const s of flatSets(w, d)) {
      const r = l.sets[s.key];
      if (!r) continue;
      sets++; reps += repsOf(r.reps);
      if (r.rest != null) { restDiff += r.rest - s.ex.rest; restN++; }
    }
  }
  const ids = [...new Set(order().flatMap(([w, d]) => flatSets(w, d).map((s) => s.id)))];
  const recs = Object.keys(prog.ex).map((id) => [id, records(id)]).filter(([, r]) => r)
    .sort((a, b) => (ids.indexOf(a[0]) + 1 || 999) - (ids.indexOf(b[0]) + 1 || 999));
  const md = restN ? Math.round(restDiff / restN) : null;
  app.innerHTML = `
    <header class="top"><h1>Progreso</h1></header>
    <div class="tiles">
      <div><b>${sessions}</b><small>entrenos</small></div>
      <div><b>${sets}</b><small>series</small></div>
      <div><b>${reps}</b><small>reps</small></div>
      <div><b>${streakWeeks()}</b><small>semanas seguidas</small></div>
    </div>
    <section class="card">
      <h2>Series por semana</h2>
      ${perWeek.map((p, i) => `<div class="wbar"><span>S${i + 1}</span><div class="bar"><i style="width:${p.total ? (p.done / p.total) * 100 : 0}%"></i></div><span class="muted small">${p.done}/${p.total}</span></div>`).join('')}
      ${md != null ? `<p class="muted small">Descanso real: ${md === 0 ? 'clavado al objetivo' : `${fmtRest(Math.abs(md))} ${md > 0 ? 'más' : 'menos'} que el objetivo de media`} (${restN} descansos).</p>` : ''}
    </section>
    <section class="card">
      <h2>Récords por ejercicio</h2>
      ${recs.length ? recs.map(([id, r]) => `<button class="exrow" data-ex="${esc(id)}"><span><b>${esc(exOf(id).name)}</b>
        <small>${r.H.length} sesiones · ${r.sets} series${r.best ? ` · 1RM ≈ ${Math.round(r.best)} kg` : ''}</small></span>
        <span class="right"><b>${esc(setTxt(r.top.s))}</b><small>máx. ${r.maxR.r} reps</small></span></button>`).join('')
        : '<p class="muted">Registra series para ver tus récords.</p>'}
    </section>`;
  app.querySelectorAll('[data-ex]').forEach((b) => (b.onclick = () => go('ex', { exId: b.dataset.ex, back: 'progress' })));
}

// ---------- Editor de rutina ----------
function renderEdit() {
  const w = state.week, W = prog.weeks[w - 1];
  const day = state.eday && DAY_ALL.includes(state.eday) ? state.eday : daysOf(w)[0] || 'lun';
  state.eday = day;
  const blocks = W.days[day];
  const hasLogs = (d) => Object.keys(logs[wkey(w, d)]?.sets || {}).length > 0;
  const opts = Object.keys(prog.ex).sort((a, b) => prog.ex[a].name.localeCompare(prog.ex[b].name, 'es'))
    .map((id) => `<option value="${esc(id)}">${esc(prog.ex[id].name)}</option>`).join('');
  app.innerHTML = `
    <header class="top"><button class="back" id="back">‹</button><div><h1>Editar rutina</h1></div><button class="sm" id="addweek">＋ Semana</button></header>
    ${weekTabs('data-ew')}
    <label>Nota de la semana<input id="wnote" value="${esc(W.note || '')}" autocomplete="off"></label>
    <div class="chips seven">${DAY_ALL.map((d) => `<button class="chip sm ${d === day ? 'on' : ''} ${W.days[d] ? 'act' : ''}" data-ed="${d}">${DAY_NAMES[d].slice(0, 3)}</button>`).join('')}</div>
    <section class="card">
      <h2>${DAY_NAMES[day]} · S${w}</h2>
      ${blocks ? `${blocks.map((b, bi) => `<div class="blk">
          <div class="row"><input class="sessname" data-b="${bi}" value="${esc(b.session)}" aria-label="Nombre de la sesión"><button class="sm" data-delb="${bi}" title="Quitar sesión">✕</button></div>
          ${b.ex.map((id, ei) => { const e = exOf(id) || { name: id, sets: 0, reps: '', rest: 0 }; return `<div class="erow">
            <span><b>${esc(e.name)}</b><small>${e.sets} × ${esc(e.reps)} · ${esc(restL(e))}</small></span>
            <button class="sm" data-mv="${bi},${ei},-1" ${ei ? '' : 'disabled'}>↑</button>
            <button class="sm" data-mv="${bi},${ei},1" ${ei < b.ex.length - 1 ? '' : 'disabled'}>↓</button>
            <button class="sm" data-del="${bi},${ei}">✕</button></div>`; }).join('')}
          <select data-add="${bi}"><option value="">＋ Añadir ejercicio…</option>${opts}</select>
        </div>`).join('')}
        <button id="addsess">＋ Sesión</button>
        <button id="copyday">Copiar ${DAY_NAMES[day]} a todas las semanas</button>
        <button class="dangerbtn" id="rmday">Quitar ${DAY_NAMES[day]} de S${w}</button>`
        : `<p class="muted">No hay entreno este día.</p><button class="primary" id="addday">＋ Añadir entreno el ${DAY_NAMES[day].toLowerCase()}</button>`}
    </section>
    <section class="card">
      <p class="muted small">Los ejercicios (series, reps, descanso) se editan en Ejercicios y valen para todas las semanas.</p>
      ${prog.weeks.length > 1 && w === prog.weeks.length ? `<button class="dangerbtn" id="rmweek">Borrar semana ${w}</button>` : ''}
      <button class="dangerbtn" id="reset">Restaurar rutina original</button>
    </section>`;
  const save = () => { saveProg(); render(); };
  $('#back').onclick = () => go('home');
  app.querySelectorAll('[data-ew]').forEach((b) => (b.onclick = () => { state.week = +b.dataset.ew; render(); }));
  app.querySelectorAll('[data-ed]').forEach((b) => (b.onclick = () => { state.eday = b.dataset.ed; render(); }));
  $('#wnote').onchange = (e) => { W.note = e.target.value; saveProg(); };
  $('#addweek').onclick = () => {
    prog.weeks.push(JSON.parse(JSON.stringify(W)));
    state.week = prog.weeks.length; save(); toast(`S${state.week} creada como copia de S${w}`);
  };
  $('#addday')?.addEventListener('click', () => { W.days[day] = [{ session: 'Mañana', ex: [] }]; save(); });
  $('#rmday')?.addEventListener('click', () => {
    if (!confirm(`¿Quitar el ${DAY_NAMES[day].toLowerCase()} de S${w}?${hasLogs(day) ? ' Tiene series registradas: se conservan, pero no se verán mientras el día no exista.' : ''}`)) return;
    delete W.days[day]; save();
  });
  $('#copyday')?.addEventListener('click', () => {
    if (!confirm(`¿Poner este ${DAY_NAMES[day].toLowerCase()} en todas las semanas? Reemplaza lo que hubiera ese día.`)) return;
    prog.weeks.forEach((X) => { X.days[day] = JSON.parse(JSON.stringify(blocks)); }); save(); toast('Copiado');
  });
  $('#addsess')?.addEventListener('click', () => {
    const names = new Set(blocks.map((b) => b.session));
    let name = names.has('Tarde') ? 'Sesión' : 'Tarde', i = 2;
    while (names.has(name)) name = `Sesión ${i++}`;
    blocks.push({ session: name, ex: [] }); save();
  });
  app.querySelectorAll('[data-delb]').forEach((b) => (b.onclick = () => {
    if (!confirm('¿Quitar esta sesión y sus ejercicios del día?')) return;
    blocks.splice(+b.dataset.delb, 1);
    if (!blocks.length) delete W.days[day];
    save();
  }));
  app.querySelectorAll('.sessname').forEach((inp) => (inp.onchange = () => {
    const b = blocks[+inp.dataset.b], name = inp.value.trim();
    if (!name || blocks.some((x) => x !== b && x.session === name)) { alert('Pon un nombre distinto al de las otras sesiones del día.'); return render(); }
    // Renombra también las series ya registradas de ese día (la clave incluye la sesión).
    const l = logs[wkey(w, day)];
    if (l) {
      l.sets = Object.fromEntries(Object.entries(l.sets).map(([k, v]) => { const p = k.split('|'); return [p[0] === b.session ? [name, p[1], p[2]].join('|') : k, v]; }));
      saveLogs();
    }
    b.session = name; save();
  }));
  app.querySelectorAll('[data-mv]').forEach((b) => (b.onclick = () => {
    const [bi, ei, dir] = b.dataset.mv.split(',').map(Number), ex = blocks[bi].ex;
    [ex[ei], ex[ei + dir]] = [ex[ei + dir], ex[ei]]; save();
  }));
  app.querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => {
    const [bi, ei] = b.dataset.del.split(',').map(Number);
    blocks[bi].ex.splice(ei, 1); save();
  }));
  app.querySelectorAll('[data-add]').forEach((s) => (s.onchange = () => {
    if (!s.value) return;
    const ex = blocks[+s.dataset.add].ex;
    if (ex.includes(s.value)) { alert('Ese ejercicio ya está en esta sesión.'); return render(); }
    ex.push(s.value); save();
  }));
  $('#rmweek')?.addEventListener('click', () => {
    if (!confirm(`¿Borrar la semana ${w}? Sus series registradas se conservan en la copia de seguridad, pero dejarán de verse.`)) return;
    prog.weeks.pop(); state.week = prog.weeks.length; save();
  });
  $('#reset').onclick = () => {
    if (!confirm('¿Volver a la rutina original de 4 semanas? Tus ejercicios propios se mantienen en la biblioteca y las series registradas no se borran.')) return;
    const d = defaultProg();
    prog = { ex: { ...prog.ex, ...d.ex }, weeks: d.weeks }; state.week = 1; state.eday = null; save();
  };
}

// ---------- Arranque ----------
async function boot() {
  await IDB.open();
  let p;
  [logs, weekly, timer, draft, p] = await Promise.all([
    load('se.logs', {}), load('se.weekly', {}), load('se.timer', null), load('se.draft', null), load('se.prog', null),
  ]);
  prog = mergeProg(p); saveProg();
  // Rellena IndexedDB con lo que hubiera solo en localStorage (versión anterior).
  saveLogs(); saveWeekly(); saveTimer(); saveDraft();
  const v = await load('se.view', null);
  const nw = nextWorkout();
  Object.assign(state, { week: nw.week, day: nw.day });
  // Si cerraste con un entreno a medias (o con el descanso en marcha), vuelve a él.
  const [tw, td] = timer ? timer.wkey.slice(1).split('-') : [];
  if (timer && !prog.weeks[+tw - 1]?.days[td]) { timer = null; saveTimer(); }
  if (timer) {
    Object.assign(state, { view: 'workout', week: +tw, day: td });
  } else if (v?.view === 'workout' && prog.weeks[v.week - 1]?.days[v.day]) {
    const p = progress(v.week, v.day);
    if (!p.finished && p.done > 0) Object.assign(state, { view: 'workout', week: v.week, day: v.day });
  }
  render();
  navigator.storage?.persist?.().catch(() => {});
}
document.querySelectorAll('.tabbar button').forEach((b) => (b.onclick = () => {
  if (b.dataset.view === 'train') { const n = nextWorkout(); unlockAudio(); go('workout', n); }
  else go(b.dataset.view);
}));
boot();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
