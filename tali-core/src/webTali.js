// Website Tali, free part (07.12.2026): first reading text on the result page,
// Tali session, intake (name + 3 questions), free money archetype.
// Routes are added to the same /web router (same CORS rules) by register().
//
//   GET  /web/reading-text?chartId&lang   first reading as text, no AI, no email
//   POST /web/tali/start   {chartId, lang, topic?} -> {token}   topic: work | fire
//   GET  /web/tali/state?t=token           everything the Tali page shows
//   POST /web/tali/intake  {t, name, work_now, problem, goal} -> archetype is made in the background
//                          fire: {t, name, gender, occupation, sphere} -> chapter 1 in the archetype field
//
// Paid part (save, checkout, sections, coach) comes in the next stages.

const crypto = require('crypto');
const { pool } = require('./db');
const webReading = require('./webReading');
const { typeKey } = require('./webKeys');
const program = require('./taliProgram');
const claude = require('./claudeClient');
const CHAPTER_MODEL = 'claude-opus-5-5';

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const LANGS = ['en', 'uk', 'ru'];
const STARTS_PER_IP_PER_HOUR = Number(process.env.WEB_TALI_STARTS_PER_IP_PER_HOUR || 20);
const INTAKES_PER_IP_PER_HOUR = Number(process.env.WEB_TALI_INTAKES_PER_IP_PER_HOUR || 10);
const MAX_ARCHETYPE_TRIES = 3; // per session, counting failures

const generating = new Set(); // session ids being worked on right now
const failures = new Map(); // session id -> number of failed tries

function cleanLang(v) {
  return LANGS.includes(v) ? v : 'en';
}

function cleanAnswer(v, max = 500) {
  return String(v || '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim()
    .slice(0, max);
}

// How Tali addresses the reader in RU/UA (chart form buttons, 16.12.2026). Anything else: not given.
function cleanGender(v) {
  return v === 'female' || v === 'male' ? v : null;
}

function cleanName(v) {
  return String(v || '')
    .replace(/[^\p{L}\p{M}' .-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

async function sessionByToken(t) {
  if (!TOKEN_RE.test(String(t || ''))) return null;
  const r = await pool.query(
    `SELECT s.*, w.thd_data FROM tali_sessions s JOIN web_charts w ON w.id = s.web_chart_id WHERE s.token = $1`,
    [t]
  );
  return r.rows[0] || null;
}

// What the site may see. No email, no internal ids.
function publicState(s) {
  const a = s.archetype || null;
  const crisis = a && a.crisis ? a.reply : null;
  return {
    status: s.status,
    lang: s.lang,
    topic: s.topic,
    name: s.name || '',
    typeKey: typeKey((s.thd_data && s.thd_data.chart && s.thd_data.chart.type) || '') || null,
    intake: s.intake || {},
    archetype: a && !a.crisis ? a : null,
    crisis,
    archetypePending: generating.has(s.id),
    archetypeFailed: !generating.has(s.id) && !a && Object.keys(s.intake || {}).length > 0,
    canRetry: (failures.get(s.id) || 0) < MAX_ARCHETYPE_TRIES,
    sectionsReady: Object.keys(s.sections || {}).map(Number).sort((x, y) => x - y),
    steps: s.steps_done || {},
    coachLeft: Math.max(0, (s.coach_limit || 0) - (s.coach_used || 0)),
    expiresAt: s.expires_at,
  };
}

async function notifyCrisis(sessionId) {
  const to = process.env.WEB_ORDERS_EMAIL || process.env.WEB_CONTACT_EMAIL || 'hello@natalypopovych.com';
  const when = new Date().toLocaleString('ru-RU', { timeZone: 'Europe/Kyiv' });
  await webReading.sendEmail({
    to,
    subject: 'Тали: кризисный протокол',
    paragraphs: [
      'Наталия, в программе Тали на сайте сработал кризисный протокол.',
      `Когда: ${when} (Киев). Сессия: ${sessionId}.`,
      'Тали ответила человеку тепло и дала контакты помощи. Текст сообщения в письмо не включён.',
    ],
    text: `Тали: сработал кризисный протокол. ${when}. Сессия ${sessionId}.`,
  });
}

async function generateArchetype(sessionId) {
  if (generating.has(sessionId)) return;
  generating.add(sessionId);
  try {
    const r = await pool.query(
      `SELECT s.id, s.lang, s.topic, s.name, s.intake, s.archetype, w.thd_data
       FROM tali_sessions s JOIN web_charts w ON w.id = s.web_chart_id WHERE s.id = $1`,
      [sessionId]
    );
    const s = r.rows[0];
    if (!s || s.archetype) return;

    const fire = s.topic === 'fire';
    const req = fire
      ? program.chapterRequest({ lang: s.lang, name: s.name, thdData: s.thd_data, intake: s.intake })
      : program.archetypeRequest({ topic: s.topic, lang: s.lang, name: s.name, thdData: s.thd_data, intake: s.intake });
    let result = null;
    let lastErr = null;
    for (let i = 0; i < 2 && !result; i++) {
      try {
        // Book chapters (18.12.2026, Natalia's test): Claude Opus 5.5 with thinking, the strongest writer.
        const { text } = await claude.ask(
          fire
            ? { ...req, maxTokens: 20000, model: CHAPTER_MODEL, effort: 'high', label: 'fire-ch1' }
            : { ...req, maxTokens: 7000, label: 'archetype' }
        );
        result = fire ? program.parseChapter(text) : program.parseArchetype(text);
      } catch (err) {
        lastErr = err;
        if (err instanceof claude.ClaudeBusyError) break;
      }
    }
    if (!result) throw lastErr || new Error('archetype failed');

    if (result.alert) {
      await pool.query(
        `UPDATE tali_sessions SET archetype = $2, alert_at = now(), updated_at = now() WHERE id = $1`,
        [sessionId, JSON.stringify({ crisis: true, reply: result.reply })]
      );
      notifyCrisis(sessionId).catch((err) => console.error('[web/tali] crisis letter failed:', err.message));
      return;
    }
    await pool.query(
      `UPDATE tali_sessions SET archetype = $2, status = 'archetype', updated_at = now() WHERE id = $1 AND archetype IS NULL`,
      [sessionId, JSON.stringify(result)]
    );
  } catch (err) {
    failures.set(sessionId, (failures.get(sessionId) || 0) + 1);
    console.error('[web/tali] archetype failed:', sessionId, err.message);
  } finally {
    generating.delete(sessionId);
  }
}

// ---- Book FIRE chapter preview for Natalia (17.12.2026) ----
// Only for charts listed here (Natalia's own chart), so the paid chapters are not
// given away. Results live in memory until the next restart; nothing is stored.
const PREVIEW_CHARTS = new Set(['c9d53ea9-4b37-43b0-8ad8-ecc50a26330f', '913b8749-67d8-4043-b45f-46dba6f2157b', '19df32e0-89f1-407e-be14-584508b920c9', '2f1552af-d05c-4502-9f49-9d3c2fa1803e', '46d9bbf2-8042-4905-a6ea-22ad588f0445']); // Natalia, her husband, Reflector, Projector and Manifestor test readers
const previews = new Map(); // `${chartId}:${chapter}` -> { pending, chapter, error, at }

function previousChapters(chartId) {
  const parts = [];
  for (let k = 1; k <= 5; k += 1) {
    const p = previews.get(`${chartId}:${k}`);
    const c = p && p.chapter;
    if (!c) continue;
    const titles = (c.sections || []).map((s) => s.title).join('; ');
    parts.push(`Глава ${k}. Разделы: ${titles}\nГлавное открытие: ${c.discovery}`);
  }
  return parts.join('\n\n');
}

async function makePreview(chartId, chapter, lang, intake, readerAnswers = '') {
  const id = `${chartId}:${chapter}`;
  previews.set(id, { pending: true, at: Date.now() });
  try {
    const r = await pool.query('SELECT thd_data FROM web_charts WHERE id = $1', [chartId]);
    if (!r.rows.length) throw new Error('chart_not_found');
    // Chapter 6 gathers the conclusions of chapters 1-5 written for this chart (if they are in memory).
    const previous = chapter === 6 ? previousChapters(chartId) : '';
    const req = program.chapterRequest({ lang, name: intake.name, thdData: r.rows[0].thd_data, intake, chapter, previous, readerAnswers });
    const { text } = await claude.ask({ ...req, maxTokens: 20000, model: CHAPTER_MODEL, effort: 'high', label: `fire-ch${chapter}-preview` });
    previews.set(id, { pending: false, chapter: program.parseChapter(text, chapter), at: Date.now() });
  } catch (err) {
    console.error('[web/tali] preview failed:', id, err.message);
    previews.set(id, { pending: false, error: String(err.message).slice(0, 200), at: Date.now() });
  }
}

function register(router, { clientIp, overLimit, UUID_RE }) {
  // ---- POST /web/tali/preview {chartId, chapter, lang, name, gender, occupation, sphere} ----
  // ---- GET  /web/tali/preview?chartId&chapter ----
  router.post('/tali/preview', async (req, res) => {
    const b = req.body || {};
    const chartId = String(b.chartId || '');
    if (!UUID_RE.test(chartId) || !PREVIEW_CHARTS.has(chartId)) return res.status(403).json({ error: 'not_allowed' });
    const chapter = [2, 3, 4, 5, 6].includes(Number(b.chapter)) ? Number(b.chapter) : 1;
    const cur = previews.get(`${chartId}:${chapter}`);
    if (cur && cur.pending) return res.json({ pending: true });
    const intake = {
      name: cleanAnswer(b.name, 40), gender: cleanGender(b.gender),
      occupation: cleanAnswer(b.occupation, 80), sphere: cleanAnswer(b.sphere, 200),
    };
    // Chapter 6 may get the reader's answers to the questions of chapters 1-5 (optional).
    const readerAnswers = chapter === 6 ? String(b.answers || '').slice(0, 4000) : '';
    makePreview(chartId, chapter, cleanLang(b.lang), intake, readerAnswers);
    return res.json({ pending: true });
  });
  router.get('/tali/preview', (req, res) => {
    const chartId = String(req.query.chartId || '');
    if (!PREVIEW_CHARTS.has(chartId)) return res.status(403).json({ error: 'not_allowed' });
    const chapter = [2, 3, 4, 5, 6].includes(Number(req.query.chapter)) ? Number(req.query.chapter) : 1;
    return res.json(previews.get(`${chartId}:${chapter}`) || { pending: false, none: true });
  });

  // ---- GET /web/reading-text — the free first reading, shown on the result page ----
  router.get('/reading-text', async (req, res) => {
    const chartId = String(req.query.chartId || '');
    if (!UUID_RE.test(chartId)) return res.status(400).json({ error: 'bad_chart' });
    const lang = cleanLang(req.query.lang);
    try {
      const r = await pool.query('SELECT thd_data FROM web_charts WHERE id = $1', [chartId]);
      if (!r.rows.length) return res.status(404).json({ error: 'chart_not_found' });
      // Optional first name from the chart form ("Анна, это твоё первое знакомство…"). Not stored.
      const name = String(req.query.name || '').replace(/[<>{}\r\n]/g, '').trim().slice(0, 40) || null;
      const gender = cleanGender(req.query.gender);
      const reading = webReading.composeReading(webReading.chartFacts(r.rows[0].thd_data), name, lang, gender);
      res.set('Cache-Control', 'private, max-age=3600');
      return res.json({ reading });
    } catch (err) {
      console.error('[web/reading-text] failed:', err.message);
      return res.status(500).json({ error: 'server_error' });
    }
  });

  // ---- POST /web/tali/start — a new Tali session for a chart ----
  router.post('/tali/start', async (req, res) => {
    if (overLimit(`tali-start:${clientIp(req)}`, STARTS_PER_IP_PER_HOUR)) {
      return res.status(429).json({ error: 'too_many_requests' });
    }
    const b = req.body || {};
    if (b.website) return res.status(400).json({ error: 'bad_request' });
    const chartId = String(b.chartId || '');
    if (!UUID_RE.test(chartId)) return res.status(400).json({ error: 'bad_chart' });
    const lang = cleanLang(b.lang);
    // 'work' (free money archetype) or 'fire' (book FIRE, chapter 1 as a gift).
    const topic = b.topic === 'fire' ? 'fire' : 'work';
    try {
      const chart = await pool.query('SELECT id FROM web_charts WHERE id = $1', [chartId]);
      if (!chart.rows.length) return res.status(404).json({ error: 'chart_not_found' });
      const token = crypto.randomBytes(32).toString('base64url');
      await pool.query(`INSERT INTO tali_sessions (token, web_chart_id, lang, topic) VALUES ($1, $2, $3, $4)`, [
        token,
        chartId,
        lang,
        topic,
      ]);
      return res.json({ token });
    } catch (err) {
      console.error('[web/tali/start] failed:', err.message);
      return res.status(500).json({ error: 'server_error' });
    }
  });

  // ---- GET /web/tali/state — what the Tali page shows ----
  router.get('/tali/state', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const s = await sessionByToken(req.query.t);
      if (!s) return res.status(404).json({ error: 'session_not_found' });
      return res.json(publicState(s));
    } catch (err) {
      console.error('[web/tali/state] failed:', err.message);
      return res.status(500).json({ error: 'server_error' });
    }
  });

  // ---- POST /web/tali/intake — name + three answers; the archetype is made in the background ----
  router.post('/tali/intake', async (req, res) => {
    if (overLimit(`tali-intake:${clientIp(req)}`, INTAKES_PER_IP_PER_HOUR)) {
      return res.status(429).json({ error: 'too_many_requests' });
    }
    const b = req.body || {};
    try {
      const s = await sessionByToken(b.t);
      if (!s) return res.status(404).json({ error: 'session_not_found' });
      if (s.archetype) return res.json(publicState(s)); // already done
      if (generating.has(s.id)) return res.json(publicState(s));
      if ((failures.get(s.id) || 0) >= MAX_ARCHETYPE_TRIES) return res.status(429).json({ error: 'too_many_tries' });

      // A retry after a failed try sends no answers: the saved ones are used.
      const hasSaved = Object.keys(s.intake || {}).length > 0;
      if (s.topic === 'fire' && (!hasSaved || b.occupation != null)) {
        // Book FIRE: name and gender from the chart form, one question (may be skipped).
        const intake = {
          name: cleanName(b.name),
          occupation: cleanAnswer(b.occupation, 80),
          sphere: cleanAnswer(b.sphere, 300),
          ...(cleanGender(b.gender) ? { gender: cleanGender(b.gender) } : {}),
        };
        await pool.query(`UPDATE tali_sessions SET name = $2, intake = $3, updated_at = now() WHERE id = $1`, [
          s.id,
          intake.name || null,
          JSON.stringify(intake),
        ]);
        s.name = intake.name;
        s.intake = intake;
      } else if (s.topic !== 'fire' && (!hasSaved || b.name || b.work_now)) {
        const intake = {
          name: cleanName(b.name),
          work_now: cleanAnswer(b.work_now),
          problem: cleanAnswer(b.problem),
          goal: cleanAnswer(b.goal),
          ...(cleanGender(b.gender) ? { gender: cleanGender(b.gender) } : {}),
        };
        if (!intake.name || !intake.work_now || !intake.problem || !intake.goal) {
          return res.status(400).json({ error: 'answers_required' });
        }
        await pool.query(`UPDATE tali_sessions SET name = $2, intake = $3, updated_at = now() WHERE id = $1`, [
          s.id,
          intake.name,
          JSON.stringify(intake),
        ]);
        s.name = intake.name;
        s.intake = intake;
      }
      // Not awaited: the page asks for the state every few seconds. generateArchetype marks
      // the session as "generating" before its first await, so the answer below says "pending".
      generateArchetype(s.id);
      return res.json(publicState(s));
    } catch (err) {
      console.error('[web/tali/intake] failed:', err.message);
      return res.status(500).json({ error: 'server_error' });
    }
  });
}

module.exports = { register, _test: { publicState, cleanAnswer, cleanName, cleanGender } };
