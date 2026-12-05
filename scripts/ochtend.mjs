// Morning summary: reads the shared board from Firestore and sends each brother his tasks via ntfy.
// The planning rules are read from index.html (between the PLAN/END markers), so app and summary always agree.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const planCode = [...html.matchAll(/\/\*PLAN\*\/([\s\S]*?)\/\*END\*\//g)].map(m => m[1]).join('\n');
if (!planCode) throw new Error('Planning code not found in index.html');

const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!raw) { console.log('Secret FIREBASE_SERVICE_ACCOUNT ontbreekt nog; niets verstuurd.'); process.exit(0); }
initializeApp({ credential: cert(JSON.parse(raw)) });
const fs = getFirestore();
const APP_URL = process.env.APP_URL || '';
const DRY = process.env.DRY_RUN === '1';
const FORCE = process.env.FORCE === '1';

const pad = n => String(n).padStart(2, '0');
const now = new Date(); // TZ=Europe/Amsterdam is set by the workflow
const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

const nowHM = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
const DEFAULT_TIME = { a: '07:00', b: '07:00', p: '08:00' };
const sentRef = fs.doc('huis/verzonden');

const settingsSnap = await fs.doc('huis/instellingen').get();
if (!settingsSnap.exists) { console.log('Nog geen instellingen; niets verstuurd.'); process.exit(0); }
const S = settingsSnap.data();
S.names = { a: 'Persoon 1', b: 'Persoon 2', ...(S.names || {}) };

const all = async name => (await fs.collection(name).get()).docs.map(d => ({ id: d.id, ...d.data() }));
const tasks = await all('taken');
const done = Object.fromEntries((await all('klaar')).map(d => [d.id, d]));
const swaps = Object.fromEntries((await all('ruil')).map(d => [d.id, d]));
const pokes = (await all('porren')).filter(p => !p.seen);

const rSnap = await fs.doc('huis/rooster').get();
const R = { weekly: { a: {}, b: {} }, away: [], ...(rSnap.exists ? rSnap.data() : {}) };
const ctx = { S, tasks, done, swaps, R, today, autoCache: {}, myId: null };
vm.createContext(ctx);
const P = vm.runInContext(planCode + '\n;({itemsOn, nice, nm, add, wt, slots})', ctx);

if (S.end && today > P.add(S.end, 3)) { console.log('Vakantie voorbij; niets verstuurd.'); process.exit(0); }

const sent = { ...((await sentRef.get()).data() || {}) };
const timeOf = k => (S.digest && k in S.digest) ? S.digest[k] : DEFAULT_TIME[k];
const mins = hm => { const [h, m] = String(hm).split(':').map(Number); return h * 60 + (m || 0); };
// send at the chosen time, or up to 3 hours later if GitHub started the run late; never again the same day
const due = k => FORCE || (!!timeOf(k) && mins(nowHM) >= mins(timeOf(k)) && mins(nowHM) < mins(timeOf(k)) + 180 && sent[k] !== today);
const markSent = k => { if (!DRY && !FORCE) sent[k] = today; };
if (!['a', 'b', 'p'].some(due)) { console.log(`${nowHM}: niemand aan de beurt.`); process.exit(0); }

const yesterday = P.add(today, -1);
const todayItems = P.itemsOn(today);
ctx.today = yesterday; ctx.autoCache = {};
const yItems = P.itemsOn(yesterday).filter(i => !i.late);
ctx.today = today; ctx.autoCache = {};

for (const k of ['a', 'b']) {
  const topic = S.topics && S.topics[k];
  if (!topic) { console.log(`Geen meldingskanaal voor ${k}`); continue; }
  if (!due(k)) continue;
  const mine = todayItems.filter(i => i.who === k || i.who === 'samen');
  const pts = mine.reduce((s, i) => s + P.wt(i.t), 0);
  const lines = mine.map(i => {
    const extra = [i.late ? 'blijven liggen' : '', swaps[i.key] ? 'overgenomen' : '', i.who === 'samen' ? 'samen' : ''].filter(Boolean).join(', ');
    const n = P.slots(i.t);
    return `• ${i.time ? i.time + ' ' : ''}${i.t.title}${n > 1 ? ` (${i.j + 1}/${n})` : ''}${extra ? ` (${extra})` : ''}`;
  });
  const missed = yItems.filter(i => (i.who === k || i.who === 'samen') && !done[i.key]).length;
  const myPokes = pokes.filter(p => p.to === k && p.date >= yesterday).map(p => `${p.fromName || (p.from === 'p' ? 'Papa of mama' : P.nm(p.from))}: ${p.text}`);
  const left = S.end ? Math.round((new Date(S.end + 'T12:00') - new Date(today + 'T12:00')) / 864e5) : null;

  const parts = [mine.length ? lines.join('\n') : 'Vandaag niets op je lijst.'];
  if (missed) parts.push(`Gisteren ${missed === 1 ? 'is 1 taak' : `zijn ${missed} taken`} niet afgevinkt.`);
  if (myPokes.length) parts.push(myPokes.join('\n'));
  if (left !== null && left > 0 && !(S.start && today < S.start)) parts.push(`Nog ${left} ${left === 1 ? 'dag' : 'dagen'} tot papa en mama terug zijn.`);

  const title = `Goedemorgen ${S.names[k]}: ${mine.length} ${mine.length === 1 ? 'taak' : 'taken'}${pts ? ` (${pts} punten)` : ''}`;
  const message = parts.join('\n\n');
  if (DRY) { console.log(`--- ${topic}\n${title}\n${message}`); continue; }
  const res = await fetch('https://ntfy.sh/', {
    method: 'POST',
    body: JSON.stringify({ topic, title, message, click: APP_URL || undefined, tags: ['sunrise'] }),
  });
  console.log(`${S.names[k]}: ${res.status}`);
  if (!res.ok) process.exitCode = 1; else markSent(k);
}

// Parents: one short summary on their own channel
const pTopic = S.topics && S.topics.p;
if (pTopic && (S.parents || []).length && due('p')) {
  const line = k => {
    const mine = todayItems.filter(i => i.who === k || i.who === 'samen');
    const y = yItems.filter(i => i.who === k || i.who === 'samen');
    const yDone = y.filter(i => done[i.key]).length;
    return `${S.names[k]}: ${mine.length} ${mine.length === 1 ? 'taak' : 'taken'} vandaag` + (y.length ? `, gisteren ${yDone} van ${y.length} gedaan` : '');
  };
  const open = todayItems.filter(i => i.late).length;
  const parts = [line('a'), line('b')];
  if (open) parts.push(`${open} ${open === 1 ? 'taak is' : 'taken zijn'} blijven liggen.`);
  const pPokes = pokes.filter(p => p.to === 'p' && p.date >= yesterday).map(p => `${p.fromName || P.nm(p.from)}: ${p.text}`);
  if (pPokes.length) parts.push(pPokes.join('\n'));
  const title = 'Takenbord thuis vandaag';
  const message = parts.join('\n');
  if (DRY) console.log(`--- ${pTopic}\n${title}\n${message}`);
  else {
    const res = await fetch('https://ntfy.sh/', { method: 'POST', body: JSON.stringify({ topic: pTopic, title, message, click: APP_URL || undefined, tags: ['house'] }) });
    console.log(`Ouders: ${res.status}`);
    if (!res.ok) process.exitCode = 1; else markSent('p');
  }
}

if (!DRY && !FORCE) await sentRef.set(sent);
