// IPIP-VIA: Empfängt Sitzungen und Eingaben aus der Web-App und schreibt sie in Google Sheets.
//
// Einrichtung:
// 1. Google Sheet anlegen (Name egal).
// 2. Erweiterungen > Apps Script, diesen Code einfügen, TOKEN unten setzen
//    (gleicher Wert wie SYNC_TOKEN in app.js).
// 3. Bereitstellen > Neue Bereitstellung > Typ "Web-App"
//    Ausführen als: Ich · Zugriff: Jeder
// 4. Die URL (endet auf /exec) als SYNC_URL in app.js eintragen.

const TOKEN = 'HIER_TOKEN_EINTRAGEN';

const SESSION_COLS = ['id', 'mode', 'createdAt', 'finishedAt', 'answered', 'total', 'carried', 'answersJson', 'syncedAt'];
const EVENT_COLS = ['sid', 'seq', 't', 'item', 'action', 'value'];

function doPost(e) {
  const json = (obj) => ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
  try {
    const body = JSON.parse(e.postData.contents);
    if (body.token !== TOKEN) return json({ ok: false, error: 'forbidden' });

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sessions = sheetWithHeader(ss, 'Sitzungen', SESSION_COLS);
    const events = sheetWithHeader(ss, 'Eingaben', EVENT_COLS);

    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      if (body.session) upsertSession(sessions, body.session);
      const added = appendEvents(events, body.events || []);
      return json({ ok: true, added: added });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return json({ ok: false, error: String(err) });
  }
}

function sheetWithHeader(ss, name, cols) {
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(cols);
    sh.setFrozenRows(1);
  }
  return sh;
}

// Sitzung anlegen oder aktualisieren (Schlüssel: id).
function upsertSession(sh, s) {
  const row = [s.id, s.mode, s.createdAt, s.finishedAt || '', s.answered, s.total,
    s.carried, s.answersJson, new Date().toISOString()];
  const ids = sh.getLastRow() > 1
    ? sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map((r) => r[0])
    : [];
  const idx = ids.indexOf(s.id);
  if (idx >= 0) sh.getRange(idx + 2, 1, 1, row.length).setValues([row]);
  else sh.appendRow(row);
}

// Eingaben anhängen; bereits vorhandene (sid + seq) werden übersprungen.
function appendEvents(sh, evs) {
  if (!evs.length) return 0;
  const seen = new Set();
  if (sh.getLastRow() > 1) {
    sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues()
      .forEach((r) => seen.add(r[0] + '|' + r[1]));
  }
  const rows = evs
    .filter((ev) => !seen.has(ev.sid + '|' + ev.seq))
    .map((ev) => [ev.sid, ev.seq, ev.t, ev.item, ev.action, ev.value === undefined ? '' : ev.value]);
  if (rows.length) {
    sh.getRange(sh.getLastRow() + 1, 1, rows.length, EVENT_COLS.length).setValues(rows);
  }
  return rows.length;
}
