'use strict';

// ---------- Konfiguration ----------
const STORE_KEY = 'ipip-via:v1';
const MODES = {
  kurz3: { label: 'Kurzform', detail: '3 Aussagen pro Stärke (72)', n: 3 },
  kurz2: { label: 'Kurzform', detail: '2 Aussagen pro Stärke (48)', n: 2 },
  voll: { label: 'Langform', detail: 'alle 213 Aussagen', n: null },
};
const DE = {
  App: 'Sinn für das Schöne', Cap: 'Bindungsfähigkeit / Liebe', Cit: 'Teamwork',
  Cur: 'Neugier', Equ: 'Fairness', For: 'Vergebungsbereitschaft', Gra: 'Dankbarkeit',
  Hop: 'Hoffnung / Optimismus', Hum: 'Humor', Ind: 'Ausdauer / Fleiß',
  Int: 'Authentizität / Ehrlichkeit', Jud: 'Urteilsvermögen / Offenheit',
  Kin: 'Freundlichkeit / Großzügigkeit', Lea: 'Führungsvermögen', Lov: 'Liebe zum Lernen',
  Mod: 'Bescheidenheit', Ori: 'Kreativität / Originalität', Per: 'Weisheit / Weitblick',
  Pru: 'Umsicht', Sel: 'Selbstregulation', Soc: 'Soziale Intelligenz',
  Spi: 'Spiritualität / Sinn', Val: 'Mut / Tapferkeit', Zes: 'Enthusiasmus / Tatendrang',
};
const LABELS = ['trifft gar nicht zu', 'eher nicht', 'teils/teils', 'eher', 'trifft voll zu'];

// Google-Sheets-Anbindung (siehe google-apps-script/Code.gs). Leer = nur lokal speichern.
const SYNC_URL = 'https://script.google.com/macros/s/AKfycbx4ErUN1eofjuU6UeBLwnsRevLPItVJuxywrT7qcb4UTIdBJMpuPZq1HeC5eQFwDt6_/exec';
const SYNC_TOKEN = '066d7bee7c174f7bf9d438d4c9fe4a51';

// ---------- Zustand ----------
let SCALES = [];
let store = loadStore();
const ui = { view: 'start', sid: null, back: 'start', carry: true, msg: '' };
const itemCache = {};

// ---------- Hilfsfunktionen ----------
const $ = (sel) => document.querySelector(sel);
const app = $('#app');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const now = () => new Date().toISOString();
const fmtDate = (t) => (t ? new Date(t).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '–');
const fmt2 = (x) => x.toFixed(2).replace('.', ',');
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const phrase = (t) => 'I ' + t[0].toLowerCase() + t.slice(1);
const getSession = (id) => store.sessions.find((s) => s.id === id);
const answeredCount = (s) => s.order.filter((id) => s.answers[id] !== undefined).length;
const missingIds = (s) => s.order.filter((id) => s.answers[id] === undefined);
const latest = (pred) => [...store.sessions].reverse().find(pred);

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- Speicher ----------
function loadStore() {
  const raw = localStorage.getItem(STORE_KEY);
  if (!raw) return { version: 1, sessions: [] };
  try {
    const s = JSON.parse(raw);
    if (Array.isArray(s.sessions)) return s;
  } catch (e) { /* unten */ }
  // Defekte Daten nicht überschreiben: als Sicherung ablegen.
  localStorage.setItem(STORE_KEY + ':defekt:' + Date.now(), raw);
  return { version: 1, sessions: [] };
}

function persist() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
  } catch (e) {
    ui.msg = 'Speichern fehlgeschlagen (Browser-Speicher voll oder deaktiviert): ' + e.message;
  }
}

function record(s, ev) {
  s.events.push({ t: now(), ...ev });
}

// Sync: Sitzung + noch nicht übertragene Eingaben an das Apps Script senden.
// Serialisiert über eine Kette, damit keine Eingabe doppelt geschickt wird.
let syncChain = Promise.resolve();

function syncSession(s) {
  if (!SYNC_URL) return Promise.resolve();
  const from = s.synced || 0;
  const upto = s.events.length;
  const payload = {
    token: SYNC_TOKEN,
    session: {
      id: s.id, mode: s.mode, createdAt: s.createdAt, finishedAt: s.finishedAt || '',
      answered: answeredCount(s), total: s.order.length, carried: s.carried || 0,
      answersJson: JSON.stringify(s.answers),
    },
    events: s.events.slice(from, upto).map((ev, k) => ({ sid: s.id, seq: from + k + 1, ...ev })),
  };
  return fetch(SYNC_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
  })
    .then((r) => r.json())
    .then((res) => {
      if (!res.ok) throw new Error(res.error || 'unbekannter Fehler');
      s.synced = upto;
      persist();
    });
}

function queueSync(sessions) {
  if (!SYNC_URL) return;
  for (const s of sessions) {
    syncChain = syncChain
      .then(() => syncSession(s))
      .then(() => { if (ui.view === 'data') render(); })
      .catch((err) => { ui.msg = 'Sync fehlgeschlagen: ' + err.message; render(); });
  }
}

function unsyncedCount() {
  return store.sessions.reduce((n, s) => n + (s.events.length - (s.synced || 0)), 0);
}

// ---------- Testlogik (entspricht via.py) ----------
function buildItems(mode) {
  const m = MODES[mode];
  const items = [];
  for (const s of SCALES) {
    let idx = s.items.map((_, i) => i);
    if (m.n) {
      const pos = idx.filter((i) => s.items[i].key === 1);
      const neg = idx.filter((i) => s.items[i].key === -1);
      idx = neg.length ? [...pos.slice(0, m.n - 1), ...neg.slice(0, 1)] : pos.slice(0, m.n);
      idx.sort((a, b) => a - b);
    }
    for (const i of idx) {
      const it = s.items[i];
      items.push({ id: s.abbr + i, abbr: s.abbr, name: s.name, text: it.text, key: it.key });
    }
  }
  return items;
}

function itemsFor(mode) {
  return (itemCache[mode] ||= buildItems(mode));
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Antworten aller früheren Sitzungen (neuere überschreiben ältere).
function priorAnswers() {
  const prior = {};
  const sorted = [...store.sessions].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const s of sorted) Object.assign(prior, s.answers);
  return prior;
}

function startSession(mode, carry) {
  const ids = itemsFor(mode).map((i) => i.id);
  const prior = carry ? priorAnswers() : {};
  const answers = {};
  for (const id of ids) if (prior[id] !== undefined) answers[id] = prior[id];
  const shuffled = shuffle(ids);
  const s = {
    id: uid(), mode, createdAt: now(), finishedAt: null,
    order: [
      ...shuffled.filter((id) => answers[id] === undefined),
      ...shuffled.filter((id) => answers[id] !== undefined),
    ],
    pos: 0, answers, carried: Object.keys(answers).length, events: [],
  };
  s.pos = firstOpen(s);
  store.sessions.push(s);
  persist();
  return s;
}

function firstOpen(s) {
  let p = 0;
  while (p < s.order.length && s.answers[s.order[p]] !== undefined) p++;
  return p;
}

function nextOpen(s, from) {
  let p = from + 1;
  while (p < s.order.length && s.answers[s.order[p]] !== undefined) p++;
  return p;
}

function evaluate(s) {
  const items = itemsFor(s.mode);
  const rows = [];
  for (const sc of SCALES) {
    const its = items.filter((it) => it.abbr === sc.abbr);
    const vals = its
      .filter((it) => s.answers[it.id] !== undefined)
      .map((it) => (it.key === 1 ? s.answers[it.id] : 6 - s.answers[it.id]));
    if (vals.length) {
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      rows.push({ abbr: sc.abbr, name: sc.name, mean, k: vals.length, n: its.length });
    }
  }
  rows.sort((x, y) => y.mean - x.mean);
  return rows;
}

// ---------- Aktionen ----------
function afterAction(s) {
  if (answeredCount(s) === s.order.length) {
    s.finishedAt = s.finishedAt || now();
    ui.view = 'result'; ui.back = 'start';
  } else if (s.pos >= s.order.length) {
    ui.view = 'missing';
  } else {
    ui.view = 'test';
  }
  persist();
  render();
  queueSync([s]);
}

function testAction(kind, value) {
  const s = getSession(ui.sid);
  if (!s) { ui.view = 'start'; return render(); }
  if (s.pos >= s.order.length) return afterAction(s);
  const id = s.order[s.pos];
  if (kind === 'answer') {
    s.answers[id] = value;
    record(s, { item: id, action: 'answer', value });
    s.pos = nextOpen(s, s.pos);
  } else if (kind === 'skip') {
    record(s, { item: id, action: 'skip' });
    s.pos = nextOpen(s, s.pos);
  } else if (kind === 'back') {
    if (s.pos === 0) return;
    record(s, { item: id, action: 'back' });
    s.pos -= 1;
  }
  afterAction(s);
}

function goHome() {
  ui.view = 'start';
  persist();
  render();
}

function markdown(s) {
  const rows = evaluate(s);
  const done = answeredCount(s), n = s.order.length;
  const L = [
    `# IPIP-VIA Ergebnis (${s.finishedAt ? fmtDate(s.finishedAt) : 'unvollständig'})`, '',
    `Modus: ${MODES[s.mode].label}, ${MODES[s.mode].detail}`,
    `Beantwortet: ${done}/${n} Aussagen. Werte = Mittelwert 1–5 (umgepolte Items berücksichtigt).`, '',
    '| # | Stärke | Wert | Profil | Items |', '|---|---|---|---|---|',
  ];
  rows.forEach((r, i) => {
    const b = i < 5 ? '**' : '';
    L.push(`| ${i + 1} | ${b}${DE[r.abbr]}${b} (${r.name}) | ${fmt2(r.mean)} | ${'█'.repeat(Math.round((r.mean - 1) * 7.5))} | ${r.k}/${r.n} |`);
  });
  L.push('', 'Hinweis: Rangfolge ist relativ zu dir selbst (keine Normstichprobe). Quelle: IPIP-VIA, Goldberg et al., ipip.ori.org – Public Domain.');
  return L.join('\n') + '\n';
}

// ---------- Views ----------
function render() {
  const msg = ui.msg; ui.msg = '';
  const s = getSession(ui.sid);
  let html;
  if (ui.view === 'test' && s) html = viewTest(s);
  else if (ui.view === 'missing' && s) html = viewMissing(s);
  else if (ui.view === 'result' && s) html = viewResult(s);
  else if (ui.view === 'data') html = viewData();
  else { ui.view = 'start'; html = viewStart(); }
  app.innerHTML = (msg ? `<div class="msg">${esc(msg)}</div>` : '') + html;
}

function viewStart() {
  const open = latest((s) => !s.finishedAt);
  const done = latest((s) => s.finishedAt);
  const prior = Object.keys(priorAnswers()).length;
  return `
  <section class="card">
    <p>Antworte spontan, wie du <em>meistens</em> bist. Jede Eingabe wird sofort gespeichert.</p>
    ${open ? `<div class="resume">
      <strong>Offene Sitzung</strong> · ${MODES[open.mode].label} (${MODES[open.mode].detail})<br>
      ${answeredCount(open)}/${open.order.length} beantwortet · gestartet ${fmtDate(open.createdAt)}<br>
      <button class="primary" data-act="resume" data-arg="${open.id}">Fortsetzen</button>
    </div>` : ''}
    <h2>Neuer Test</h2>
    <label class="check">
      <input type="checkbox" id="carry" ${ui.carry ? 'checked' : ''} ${prior ? '' : 'disabled'}>
      Frühere Antworten übernehmen${prior ? ` (${prior} vorhanden)` : ' (keine vorhanden)'}
    </label>
    <div class="modes">
      ${Object.entries(MODES).map(([k, m]) => `
        <button data-act="start" data-arg="${k}">
          <strong>${m.label}</strong><span>${m.detail}</span>
        </button>`).join('')}
    </div>
  </section>
  <nav class="links">
    ${done ? `<button class="link" data-act="result" data-arg="${done.id}" data-back="start">Letztes Ergebnis</button>` : ''}
    <button class="link" data-act="data">Daten &amp; Speicher</button>
  </nav>`;
}

function viewTest(s) {
  const id = s.order[s.pos];
  const it = itemsFor(s.mode).find((x) => x.id === id);
  const done = answeredCount(s), n = s.order.length;
  const prev = s.answers[id];
  return `
  <section class="card">
    <div class="progress"><div style="width:${((done / n) * 100).toFixed(1)}%"></div></div>
    <div class="meta">${done}/${n} beantwortet · ${MODES[s.mode].label}, ${MODES[s.mode].detail}</div>
    <p class="statement">${esc(phrase(it.text))}</p>
    <p class="hint">${prev ? `bisher: ${prev} (${LABELS[prev - 1]})` : '\u00a0'}</p>
    <div class="scale">
      ${[1, 2, 3, 4, 5].map((v) => `
        <button data-act="answer" data-arg="${v}" class="${prev === v ? 'sel' : ''}">
          <span class="num">${v}</span><span class="lbl">${LABELS[v - 1]}</span>
        </button>`).join('')}
    </div>
    <div class="nav">
      <button data-act="back" ${s.pos === 0 ? 'disabled' : ''}>← Zurück (b)</button>
      <button data-act="skip">Überspringen (s)</button>
      <button data-act="quit">Speichern &amp; beenden (q)</button>
    </div>
    <p class="hint">Tasten: 1–5 antworten · b zurück · s überspringen · q speichern &amp; beenden</p>
  </section>`;
}

function viewMissing(s) {
  const m = missingIds(s).length;
  return `
  <section class="card">
    <h2>${m} Aussage${m > 1 ? 'n' : ''} übersprungen</h2>
    <p>Du hast ${m} Aussage${m > 1 ? 'n' : ''} ausgelassen. Nochmal durchgehen oder jetzt auswerten?</p>
    <div class="nav">
      <button class="primary" data-act="retry">Nochmal durchgehen</button>
      <button data-act="result-now">Auswertung trotzdem</button>
      <button data-act="quit">Später fortsetzen</button>
    </div>
  </section>`;
}

function viewResult(s) {
  const rows = evaluate(s);
  const done = answeredCount(s), n = s.order.length;
  const top = rows.slice(0, 5).map((r) => DE[r.abbr]).join(', ');
  const back = ui.back === 'data' ? 'data' : 'to-start';
  const backLabel = ui.back === 'data' ? '← Zurück zu Daten' : '← Startseite';
  return `
  <section class="card">
    <h2>Deine Charakterstärken</h2>
    <div class="meta">${MODES[s.mode].label}, ${MODES[s.mode].detail} · ${done}/${n} beantwortet${s.finishedAt ? '' : ' · unvollständig'}</div>
    <table>
      <thead><tr><th>#</th><th>Stärke</th><th>Wert</th><th>Profil</th><th>Items</th></tr></thead>
      <tbody>
        ${rows.map((r, i) => `
          <tr class="${i < 5 ? 'top' : ''}">
            <td>${i + 1}</td>
            <td>${i < 5 ? '★ ' : ''}${esc(DE[r.abbr])}<small>${esc(r.name)}</small></td>
            <td class="num">${fmt2(r.mean)}</td>
            <td><div class="bar"><div style="width:${(((r.mean - 1) / 4) * 100).toFixed(1)}%"></div></div></td>
            <td class="num">${r.k}/${r.n}</td>
          </tr>`).join('')}
      </tbody>
    </table>
    ${rows.length >= 5 ? `<p class="top-list"><strong>★ Top 5 (Signaturstärken):</strong> ${esc(top)}</p>` : ''}
    ${s.mode !== 'voll' ? '<p class="hint">Kurzform: grobe Orientierung. Plätze mit kleinem Abstand sind praktisch gleichauf.</p>' : ''}
    <p class="hint">Rangfolge ist relativ zu dir selbst (keine Normstichprobe).</p>
    <div class="nav">
      <button data-act="${back}">${backLabel}</button>
      <button data-act="md" data-arg="${s.id}">Als Markdown speichern</button>
      ${s.finishedAt ? '' : `<button class="primary" data-act="resume" data-arg="${s.id}">Weiter testen</button>`}
    </div>
  </section>`;
}

function viewData() {
  const sessions = [...store.sessions].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const events = store.sessions.reduce((n, s) => n + s.events.length, 0);
  const bytes = new Blob([JSON.stringify(store)]).size;
  return `
  <section class="card">
    <h2>Gespeicherte Eingaben</h2>
    <p class="storage-info">
      Speicherort: <strong>localStorage</strong> dieses Browsers für diese Adresse.
      Andere Geräte und Browser sehen die Daten nicht; Browserdaten löschen entfernt sie.
      Für eine Sicherung oder Übertragung: Export und Import.
    </p>
    <p class="storage-info">${store.sessions.length} Sitzung(en) · ${events} protokollierte Eingaben · ca. ${(bytes / 1024).toFixed(1)} KB</p>
    <p class="storage-info">${SYNC_URL
      ? `Google Sheets: ${unsyncedCount() ? `${unsyncedCount()} Eingabe(n) noch nicht übertragen` : 'alles übertragen'}`
      : 'Google Sheets: nicht konfiguriert (SYNC_URL in app.js leer)'}</p>
    <div class="tools">
      <button data-act="sync-all" ${SYNC_URL ? '' : 'disabled'}>Jetzt synchronisieren</button>
      <button data-act="export" ${store.sessions.length ? '' : 'disabled'}>Export (JSON)</button>
      <label>Import: <input type="file" id="import" accept="application/json,.json"></label>
      <button class="danger" data-act="wipe" ${store.sessions.length ? '' : 'disabled'}>Alle Daten löschen</button>
    </div>
    <div class="nav"><button data-act="to-start">← Startseite</button></div>
  </section>
  <section>
    <h2>Sitzungen</h2>
    ${sessions.length ? sessions.map(sessionCard).join('') : '<p>Noch keine Eingaben.</p>'}
  </section>`;
}

function sessionCard(s) {
  const txt = Object.fromEntries(itemsFor(s.mode).map((i) => [i.id, i.text]));
  const n = s.order.length, done = answeredCount(s);
  const label = (ev) => ev.action === 'answer' ? `Antwort ${ev.value}` : ev.action === 'skip' ? 'übersprungen' : 'zurück';
  return `
  <div class="session">
    <div class="head">
      <strong>${fmtDate(s.createdAt)} · ${MODES[s.mode].label} ${esc(MODES[s.mode].detail)}</strong>
      <span>${done}/${n} · ${s.finishedAt ? 'fertig' : 'offen'}${s.carried ? ` · ${s.carried} übernommen` : ''}</span>
    </div>
    <div class="actions">
      <button data-act="result" data-arg="${s.id}" data-back="data">Ergebnis</button>
      ${s.finishedAt ? '' : `<button data-act="resume" data-arg="${s.id}">Fortsetzen</button>`}
      <button class="danger" data-act="del" data-arg="${s.id}">Löschen</button>
    </div>
    <details>
      <summary>Eingabeprotokoll (${s.events.length})</summary>
      <div class="protocol"><table>
        ${s.events.map((ev) => `<tr><td>${fmtDate(ev.t)}</td><td>${esc(label(ev))}</td><td>${esc(txt[ev.item] || ev.item)}</td></tr>`).join('') || '<tr><td>Keine Eingaben</td></tr>'}
      </table></div>
    </details>
  </div>`;
}

// ---------- Ereignisse ----------
function onClick(e) {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const { act, arg } = el.dataset;
  switch (act) {
    case 'start': {
      const s = startSession(arg, ui.carry);
      ui.sid = s.id; ui.back = 'start';
      return afterAction(s);
    }
    case 'resume': {
      const s = getSession(arg);
      if (!s) return;
      ui.sid = s.id;
      return afterAction(s);
    }
    case 'answer': return testAction('answer', Number(arg));
    case 'back': return testAction('back');
    case 'skip': return testAction('skip');
    case 'quit': return goHome();
    case 'to-start': return goHome();
    case 'retry': {
      const s = getSession(ui.sid);
      if (!s) return goHome();
      s.order = [...missingIds(s), ...s.order.filter((id) => s.answers[id] !== undefined)];
      s.pos = 0;
      ui.view = 'test';
      persist();
      return render();
    }
    case 'result-now': {
      ui.view = 'result'; ui.back = 'start';
      persist();
      return render();
    }
    case 'result': {
      ui.sid = arg; ui.view = 'result';
      ui.back = el.dataset.back || 'start';
      return render();
    }
    case 'md': {
      const s = getSession(arg);
      if (s) download(`ipip-via_${s.mode}_${s.createdAt.slice(0, 10)}.md`, markdown(s), 'text/markdown');
      return;
    }
    case 'data': ui.view = 'data'; return render();
    case 'sync-all': {
      queueSync(store.sessions);
      ui.msg = 'Synchronisierung gestartet.';
      return render();
    }
    case 'export': {
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
      download(`ipip-via-daten_${stamp}.json`, JSON.stringify({ exportedAt: now(), ...store }, null, 2), 'application/json');
      return;
    }
    case 'del': {
      if (!confirm('Diese Sitzung mit allen Eingaben löschen?')) return;
      store.sessions = store.sessions.filter((s) => s.id !== arg);
      persist();
      return render();
    }
    case 'wipe': {
      if (!confirm('ALLE gespeicherten Sitzungen und Eingaben löschen? Vorher Export empfohlen.')) return;
      store.sessions = [];
      persist();
      return render();
    }
  }
}

async function onChange(e) {
  if (e.target.id === 'carry') {
    ui.carry = e.target.checked;
  } else if (e.target.id === 'import') {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!Array.isArray(data.sessions)) throw new Error('kein gültiger Export');
      const have = new Set(store.sessions.map((s) => s.id));
      let added = 0;
      for (const s of data.sessions) {
        if (s && s.id && !have.has(s.id) && Array.isArray(s.order) && s.answers && Array.isArray(s.events)) {
          store.sessions.push(s); have.add(s.id); added++;
        }
      }
      persist();
      ui.msg = `${added} Sitzung(en) importiert, ${data.sessions.length - added} bereits vorhanden oder ungültig.`;
    } catch (err) {
      ui.msg = 'Import fehlgeschlagen: ' + err.message;
    }
    ui.view = 'data';
  } else {
    return;
  }
  render();
}

function onKey(e) {
  if (ui.view !== 'test' || e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k.length !== 1) return;
  if (/^[1-5]$/.test(k)) testAction('answer', Number(k));
  else if (k === 'b') testAction('back');
  else if (k === 's') testAction('skip');
  else if (k === 'q') goHome();
}

// ---------- Start ----------
app.addEventListener('click', onClick);
app.addEventListener('change', onChange);
document.addEventListener('keydown', onKey);

fetch('via_items.json')
  .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
  .then((data) => { SCALES = data; render(); })
  .catch(() => {
    app.innerHTML = '<p class="error">via_items.json konnte nicht geladen werden. Die App muss über einen Webserver laufen (GitHub Pages oder z. B. <code>python3 -m http.server</code>), nicht per Doppelklick auf index.html.</p>';
  });
