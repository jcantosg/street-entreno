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

function flatSets(week, day) {
  const out = [];
  WEEKS[week - 1].days[day].forEach((blk) => {
    blk.ex.forEach((id) => {
      const e = EX[id];
      for (let i = 1; i <= e.sets; i++) {
        out.push({ key: `${blk.session}|${id}|${i}`, session: blk.session, id, ex: e, n: i });
      }
    });
  });
  return out;
}

function progress(week, day) {
  const sets = flatSets(week, day);
  const done = sets.filter((s) => logs[wkey(week, day)]?.sets?.[s.key]).length;
  return { done, total: sets.length };
}

// Último registro de ese ejercicio y número de serie en un entreno anterior.
function previous(week, day, id, n) {
  const order = [];
  for (let w = 1; w <= 4; w++) DAY_ORDER.forEach((d) => order.push([w, d]));
  const idx = order.findIndex(([w, d]) => w === week && d === day);
  for (let i = idx - 1; i >= 0; i--) {
    const [w, d] = order[i];
    const sets = logs[wkey(w, d)]?.sets;
    if (!sets) continue;
    const hit = Object.entries(sets).find(([k]) => k.split('|')[1] === id && +k.split('|')[2] === n)
      || Object.entries(sets).find(([k]) => k.split('|')[1] === id);
    if (hit) return { ...hit[1], where: `S${w} ${DAY_NAMES[d]}` };
  }
  return null;
}

function nextWorkout() {
  for (let w = 1; w <= 4; w++) for (const d of DAY_ORDER) {
    const p = progress(w, d);
    if (p.done < p.total) return { week: w, day: d };
  }
  return { week: 4, day: 'vie' };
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

function render() {
  if (state.view === 'home') renderHome();
  else if (state.view === 'workout') renderWorkout();
  else if (state.view === 'history') renderHistory();
  renderTimer();
  document.querySelectorAll('.tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.view === (state.view === 'workout' ? 'home' : state.view)));
}

// ---------- Inicio ----------
function renderHome() {
  const W = WEEKS[state.week - 1];
  const wk = `s${state.week}`;
  const wd = weekly[wk] || {};
  const ini = weekly.inicio || {};
  const nw = nextWorkout();
  app.innerHTML = `
    <header class="top"><h1>Street Entreno</h1></header>
    <div class="weeks">${WEEKS.map((w) => `<button class="${w.n === state.week ? 'on' : ''}" data-week="${w.n}">S${w.n}</button>`).join('')}</div>
    <p class="muted center">${esc(W.note)}</p>
    <div class="days">
      ${DAY_ORDER.map((d) => {
        const p = progress(state.week, d);
        const isNext = nw.week === state.week && nw.day === d;
        const exNames = [...new Set(W.days[d].flatMap((b) => b.ex.map((id) => EX[id].name.split(' (')[0])))];
        return `<button class="day ${p.done === p.total ? 'complete' : ''} ${isNext ? 'next' : ''}" data-day="${d}">
          <div class="row"><strong>${DAY_NAMES[d]}</strong><span class="pill">${p.done}/${p.total}</span></div>
          <div class="bar"><i style="width:${(p.done / p.total) * 100}%"></i></div>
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
  const cur = state.editKey ? sets.find((s) => s.key === state.editKey) : sets.find((s) => !log.sets[s.key]);
  const p = progress(week, day);

  let form = '';
  if (cur) {
    const saved = log.sets[cur.key];
    const prev = previous(week, day, cur.id, cur.n);
    // Arrastra el peso de la serie anterior de hoy si existe; si no, el del último entreno.
    const prevToday = cur.n > 1 ? log.sets[`${cur.session}|${cur.id}|${cur.n - 1}`] : null;
    const d = !saved && draft && draft.wkey === k && draft.key === cur.key ? draft : null;
    const v = saved || d || { peso: prevToday?.peso ?? prev?.peso ?? '', reps: '', rir: prevToday?.rir ?? '', notas: '' };
    const nextIdx = sets.indexOf(cur) + 1;
    const after = sets[nextIdx];
    form = `
      <section class="card current">
        <div class="row"><span class="pill">${esc(cur.session)}</span><span class="muted">Serie ${cur.n}/${cur.ex.sets}</span></div>
        <h2 class="exname">${esc(cur.ex.name)}</h2>
        <div class="targets">
          <div><b>${esc(cur.ex.reps)}</b><small>reps obj.</small></div>
          <div><b>${esc(cur.ex.restLabel)}</b><small>descanso</small></div>
        </div>
        ${prev ? `<p class="prev">Última vez (${esc(prev.where)}): <b>${esc(prev.peso || '—')}</b> × <b>${esc(prev.reps || '—')}</b> · RIR ${esc(prev.rir || '—')}</p>` : ''}
        <form id="setform">
          <label>Peso / Asistencia
            <div class="pesorow">
              <button type="button" class="step" data-step="-2.5">−</button>
              <input name="peso" value="${esc(v.peso)}" placeholder="-10 kg · 0 kg · +15 kg · 10 kg/u" autocomplete="off">
              <button type="button" class="step" data-step="2.5">+</button>
            </div>
          </label>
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
          ${saved ? '<button type="button" class="ghost" id="canceledit">Cancelar</button>' : ''}
          ${!saved && after ? `<p class="muted small center">Después: ${esc(after.ex.name)} · serie ${after.n}${after.session !== cur.session ? ` (${esc(after.session)})` : ''}</p>` : ''}
        </form>
      </section>`;
  } else {
    form = `<section class="card done-card"><h2>🎉 Entreno completado</h2><p class="muted">${DAY_NAMES[day]} · Semana ${week}</p></section>`;
  }

  let lastSession = '', lastEx = '';
  const list = sets.map((s) => {
    const d = log.sets[s.key];
    let head = '';
    if (s.session !== lastSession) { head += `<h3 class="sess">${esc(s.session)}</h3>`; lastSession = s.session; lastEx = ''; }
    if (s.id !== lastEx) { head += `<div class="exhead">${esc(s.ex.name)} <small>${esc(s.ex.reps)} · ${esc(s.ex.restLabel)}</small></div>`; lastEx = s.id; }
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
      <input type="date" id="wdate" class="datein" value="${esc(log.date)}"></div><span class="pill">${p.done}/${p.total}</span></header>
    ${form}
    <section class="card list">${list}<p class="muted small">Toca una serie hecha para editarla.</p></section>`;

  $('#back').onclick = () => go('home');
  $('#wdate').onchange = (e) => { log.date = e.target.value; saveLogs(); };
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
  f.querySelectorAll('[data-step]').forEach((b) => (b.onclick = () => { f.peso.value = stepPeso(f.peso.value, +b.dataset.step); }));
  // Guarda lo que vas escribiendo para no perderlo si se cierra la app antes de "Serie hecha".
  const keepDraft = () => {
    if (log.sets[cur.key]) return;
    draft = { wkey: k, key: cur.key, peso: f.peso.value, reps: f.reps.value, rir: f.rir.value, notas: f.notas.value };
    saveDraft();
  };
  f.addEventListener('input', keepDraft);
  f.addEventListener('click', () => setTimeout(keepDraft));
  f.onsubmit = (e) => {
    e.preventDefault();
    unlockAudio();
    const prevSaved = log.sets[cur.key];
    const rec = { peso: f.peso.value.trim(), reps: f.reps.value.trim(), rir: f.rir.value, notas: f.notas.value.trim(), ts: prevSaved?.ts ?? Date.now() };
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

// Suma/resta kg conservando el formato: "-10 kg", "+15 kg", "10 kg/u", "0 kg".
function stepPeso(val, step) {
  const m = String(val).match(/^\s*([+-]?)\s*(\d+(?:[.,]\d+)?)?\s*(kg)?\s*(\/u)?\s*$/i);
  if (!m) return val;
  const old = (m[1] === '-' ? -1 : 1) * parseFloat((m[2] || '0').replace(',', '.'));
  const n = Math.round((old + step) * 10) / 10;
  const perUnit = !!m[4];
  // "+" para lastre si ya lo tenía o si se parte de 0/vacío; "/u" y pesos sin signo se dejan sin signo.
  const usePlus = !perUnit && (m[1] === '+' || old === 0);
  const s = n < 0 ? '-' : n > 0 && usePlus ? '+' : '';
  return `${s}${String(Math.abs(n)).replace('.', ',')} kg${perUnit ? '/u' : ''}`;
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
function stopTimer() {
  if (!timer) return;
  const set = logs[timer.wkey]?.sets?.[timer.setKey];
  if (set) { set.rest = Math.round(elapsedOf(timer)); saveLogs(); }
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
    $('#tbig').textContent = over ? `+${fmt(-left)}` : fmt(left);
    $('#tfill').style.width = `${Math.min(100, (elapsed / Math.max(1, timer.dur)) * 100)}%`;
    el.classList.toggle('over', over);
    el.classList.toggle('paused', !!timer.pausedAt);
    $('#tpause').textContent = timer.pausedAt ? '▶ Seguir' : '❚❚ Pausa';
    $('#tmin').textContent = el.classList.contains('mini') ? '' : 'Ocultar';
    if (over && !alerted) {
      alerted = true;
      navigator.vibrate?.([400, 150, 400, 150, 400]);
      beep(3);
    }
  };
  upd();
  if (!tick) tick = setInterval(upd, 250);
}

// ---------- Historial / exportar ----------
function renderHistory() {
  const rows = [];
  for (let w = 1; w <= 4; w++) for (const d of DAY_ORDER) {
    const l = logs[wkey(w, d)];
    const n = l ? Object.keys(l.sets).length : 0;
    if (n) rows.push({ w, d, l, n, total: progress(w, d).total });
  }
  app.innerHTML = `
    <header class="top"><h1>Historial</h1></header>
    <section class="card">
      ${rows.length ? rows.map((r) => `<button class="hist" data-w="${r.w}" data-d="${r.d}">
        <strong>S${r.w} · ${DAY_NAMES[r.d]}</strong><span class="muted">${esc(r.l.date || '')}</span><span class="pill">${r.n}/${r.total}</span></button>`).join('')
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
  $('#bk').onclick = () => download(`entreno-backup-${today()}.json`, JSON.stringify({ logs, weekly }, null, 2), 'application/json');
  $('#restore').onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!data.logs) throw new Error();
      if (!confirm('Esto reemplaza los datos actuales. ¿Continuar?')) return;
      logs = data.logs; weekly = data.weekly || {}; saveLogs(); saveWeekly(); toast('Copia restaurada'); render();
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
  for (let w = 1; w <= 4; w++) for (const d of DAY_ORDER) {
    const l = logs[wkey(w, d)];
    if (!l || !Object.keys(l.sets).length) continue;
    flatSets(w, d).forEach((s) => {
      const r = l.sets[s.key];
      if (!r) return;
      out.push([`S${w}`, DAY_NAMES[d], l.date || '', s.session, s.ex.name, `${s.n}/${s.ex.sets}`, s.ex.reps,
        r.peso, r.reps, r.rir, fmtRest(r.rest), s.ex.restLabel, r.notas]);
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

// ---------- Arranque ----------
async function boot() {
  await IDB.open();
  [logs, weekly, timer, draft] = await Promise.all([
    load('se.logs', {}), load('se.weekly', {}), load('se.timer', null), load('se.draft', null),
  ]);
  // Rellena IndexedDB con lo que hubiera solo en localStorage (versión anterior).
  saveLogs(); saveWeekly(); saveTimer(); saveDraft();
  const v = await load('se.view', null);
  const nw = nextWorkout();
  Object.assign(state, { week: nw.week, day: nw.day });
  // Si cerraste con un entreno a medias (o con el descanso en marcha), vuelve a él.
  if (timer) {
    const [w, d] = timer.wkey.slice(1).split('-');
    Object.assign(state, { view: 'workout', week: +w, day: d });
  } else if (v?.view === 'workout' && WEEKS[v.week - 1]?.days[v.day]) {
    const p = progress(v.week, v.day);
    if (p.done > 0 && p.done < p.total) Object.assign(state, { view: 'workout', week: v.week, day: v.day });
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
