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
//   POST /web/tali/chapter-email {t, email, news} -> chapter 1 of book FIRE as a PDF by email (28.12.2026)
//
// Paid part (save, checkout, sections, coach) comes in the next stages.

const crypto = require('crypto');
const { pool } = require('./db');
const webReading = require('./webReading');
const { typeKey } = require('./webKeys');
const program = require('./taliProgram');
const claude = require('./claudeClient');
const webOrders = require('./webOrders');
const { callBodygraph } = require('./chartCalc');
const bookPdf = require('./bookPdf');
const { bookPrice, saleOn, SALE_PRICE } = require('./bookPrice');
const CHAPTER_MODEL = 'claude-opus-5-5';

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const LANGS = ['en', 'uk', 'ru'];
const STARTS_PER_IP_PER_HOUR = Number(process.env.WEB_TALI_STARTS_PER_IP_PER_HOUR || 20);
const INTAKES_PER_IP_PER_HOUR = Number(process.env.WEB_TALI_INTAKES_PER_IP_PER_HOUR || 10);
const CHAPTER_MAILS_PER_IP_PER_HOUR = Number(process.env.WEB_MAIL_FORMS_PER_IP_PER_HOUR || 6);
const CHAPTER_MAILS_PER_BOOK_PER_HOUR = 3;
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
    ...(s.topic === 'fire' ? { book: bookState(s) } : {}),
  };
}

// ===========================================================================
// Book FIRE, paid part (19.12.2026). Chapter 1 is the gift (archetype field).
// After payment Tali writes chapters 2-5 at once, chapter 6 when the reader asks
// for it (with the reader's answers). Chapters live in tali_sessions.sections
// as {"2": chapter, ...}: no change to the database.
// ===========================================================================
const CHECKOUTS_PER_IP_PER_HOUR = Number(process.env.WEB_BOOK_CHECKOUTS_PER_IP_PER_HOUR || 10);
const MAX_CHAPTER_TRIES = 3;
const chapterJobs = new Set(); // `${sessionId}:${n}` being written now
const chapterFailures = new Map(); // `${sessionId}:${n}` -> failed tries
const EMAIL_RE = /^[^\s@<>()",;:]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/;
const ALLOWED_ORIGINS = (process.env.WEB_ALLOWED_ORIGINS || 'http://localhost:3000').split(',').map((x) => x.trim()).filter(Boolean);
const PREVIEW_ORIGIN_RE = /^https:\/\/[a-z0-9-]+\.natalia-site-f18\.pages\.dev$/;

function isPaid(s) {
  return s.status === 'paid' || s.status === 'finished';
}

function bookState(s) {
  const paid = isPaid(s);
  const sections = s.sections || {};
  const writing = [];
  const failed = [];
  for (let n = 2; n <= 6; n += 1) {
    const key = `${s.id}:${n}`;
    if (sections[n]) continue;
    if (chapterJobs.has(key)) writing.push(n);
    else if ((chapterFailures.get(key) || 0) >= MAX_CHAPTER_TRIES) failed.push(n);
  }
  return {
    paid,
    price: bookPrice(),
    chapters: paid ? sections : {},
    writing: paid ? writing : [],
    failed: paid ? failed : [],
  };
}

function previousFromSession(s) {
  const parts = [];
  const all = { 1: s.archetype, ...(s.sections || {}) };
  for (let k = 1; k <= 5; k += 1) {
    const c = all[k];
    if (!c || !c.sections) continue;
    const titles = c.sections.map((x) => x.title).join('; ');
    parts.push(`Глава ${k}. Разделы: ${titles}\nГлавное открытие: ${c.discovery || ''}`);
  }
  return parts.join('\n\n');
}

async function generateChapter(sessionId, n, readerAnswers = '') {
  const key = `${sessionId}:${n}`;
  if (chapterJobs.has(key)) return;
  chapterJobs.add(key);
  try {
    const r = await pool.query(
      `SELECT s.id, s.lang, s.name, s.intake, s.archetype, s.sections, s.status, w.thd_data
       FROM tali_sessions s JOIN web_charts w ON w.id = s.web_chart_id WHERE s.id = $1`,
      [sessionId]
    );
    const s = r.rows[0];
    if (!s || !isPaid(s) || (s.sections || {})[n]) return;
    const previous = n === 6 ? previousFromSession(s) : '';
    const req = program.chapterRequest({ lang: s.lang, name: s.name, thdData: s.thd_data, intake: s.intake, chapter: n, previous, readerAnswers });
    const { text } = await claude.ask({ ...req, maxTokens: 20000, model: CHAPTER_MODEL, effort: 'high', label: `fire-ch${n}` });
    const chapter = program.parseChapter(text, n);
    if (chapter.alert) throw new Error('unexpected alert in a book chapter');
    await pool.query(
      `UPDATE tali_sessions SET sections = sections || jsonb_build_object($2::text, $3::jsonb),
              status = CASE WHEN $2 = '6' THEN 'finished' ELSE status END, updated_at = now() WHERE id = $1`,
      [sessionId, String(n), JSON.stringify(chapter)]
    );
  } catch (err) {
    chapterFailures.set(key, (chapterFailures.get(key) || 0) + 1);
    console.error('[web/tali] book chapter failed:', key, err.message);
  } finally {
    chapterJobs.delete(key);
  }
}

/** Chapters 2-5 that are not written yet and not being written: start them (not awaited). */
function startChapters(s) {
  if (!isPaid(s)) return;
  for (let n = 2; n <= 5; n += 1) {
    const key = `${s.id}:${n}`;
    if ((s.sections || {})[n] || chapterJobs.has(key)) continue;
    if ((chapterFailures.get(key) || 0) >= MAX_CHAPTER_TRIES) continue;
    generateChapter(s.id, n);
  }
}

/** The order of this session is paid: mark the session paid. Returns true if it is paid now. */
async function markPaid(s) {
  if (isPaid(s)) return true;
  if (!s.order_ref) return false;
  const o = await pool.query(`SELECT status FROM orders WHERE order_ref = $1`, [s.order_ref]);
  if (!o.rows.length || o.rows[0].status !== 'paid') return false;
  await pool.query(
    `UPDATE tali_sessions SET status = 'paid', paid_at = COALESCE(paid_at, now()), updated_at = now() WHERE id = $1 AND status NOT IN ('paid','finished')`,
    [s.id]
  );
  s.status = 'paid';
  return true;
}

/** Called by the LiqPay callback when a book order is paid. */
async function onBookPaid(ref) {
  const r = await pool.query(`SELECT * FROM tali_sessions WHERE order_ref = $1`, [ref]);
  const s = r.rows[0];
  if (!s) return;
  if (await markPaid(s)) startChapters(s);
}

function siteOriginOf(req) {
  const origin = req.headers.origin;
  return origin && (ALLOWED_ORIGINS.includes(origin) || PREVIEW_ORIGIN_RE.test(origin)) ? origin : webOrders.SITE_URL;
}

// Promo for readers of the old Tali bot (19.12.2026): the first book for $9.9 until 31.12.2026
// (Kyiv time). The word can be changed in Render: WEB_BOOK_PROMO_CODE (several, comma separated).
// While the sale for everyone is on (bookPrice.js) the word keeps working and gives the same price.
const PROMO_PRICE = SALE_PRICE;
const PROMO_UNTIL = Date.parse(process.env.WEB_BOOK_PROMO_UNTIL || '2026-12-31T21:59:59Z');
const PROMO_CODES = (process.env.WEB_BOOK_PROMO_CODE || 'TALI,ТАЛИ').split(',').map((x) => x.trim().toUpperCase()).filter(Boolean);
function promoOk(code) {
  const c = String(code || '').trim().toUpperCase();
  return !!c && (Date.now() <= PROMO_UNTIL || saleOn()) && PROMO_CODES.includes(c);
}

// ---- Chapter 1 by email (28.12.2026) ----
// The site shows these sentences next to the form (lib/content/bookReader.ts, mailConsent + mailNews).
// If you change one there, change it here too and bump the version.
const MAIL_CONSENT_VERSION = '2026-12-28';
const MAIL_CONSENTS = {
  ru: {
    chapter: 'Нажимая кнопку, ты соглашаешься с Политикой конфиденциальности.',
    news: 'Хочу получать письма от Натали: новости, новые книги и скидки. Отписаться можно в любой момент.',
  },
  uk: {
    chapter: 'Натискаючи кнопку, ти погоджуєшся з Політикою конфіденційності.',
    news: 'Хочу отримувати листи від Наталі: новини, нові книги та знижки. Відписатися можна будь-коли.',
  },
  en: {
    chapter: 'By pressing the button you agree to the Privacy Policy.',
    news: 'I want to get letters from Nataly: news, new books and discounts. I can unsubscribe at any time.',
  },
};

const escHtml = (v) => String(v).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

function chapterLetter(lang, name, bookUrl) {
  const L = {
    ru: {
      subject: 'Глава 1 твоей книги «Мой путь реализации»',
      hi: name ? `Привет, ${name}!` : 'Привет!',
      lines: ['Первая глава твоей книги «Мой путь реализации» во вложении, она остаётся твоей.', 'Читай без спешки и замечай, что откликается.'],
      link: 'Твоя книга на сайте, к ней можно вернуться в любой момент:',
      open: 'Открыть мою книгу',
      keep: 'Ссылка личная: по ней открывается именно твоя книга.',
      bye: ['С теплом,', 'Натали Попович'],
      why: 'Ты получаешь это письмо, потому что на сайте natalypopovych.com попросили прислать главу на этот адрес.',
    },
    uk: {
      subject: 'Розділ 1 твоєї книги «Мій шлях реалізації»',
      hi: name ? `Привіт, ${name}!` : 'Привіт!',
      lines: ['Перший розділ твоєї книги «Мій шлях реалізації» у вкладенні, він залишається твоїм.', 'Читай без поспіху й помічай, що відгукується.'],
      link: 'Твоя книга на сайті, до неї можна повернутися будь-коли:',
      open: 'Відкрити мою книгу',
      keep: 'Посилання особисте: за ним відкривається саме твоя книга.',
      bye: ['З теплом,', 'Наталі Попович'],
      why: 'Ти отримуєш цей лист, бо на сайті natalypopovych.com попросили надіслати розділ на цю адресу.',
    },
    en: {
      subject: 'Chapter 1 of your book "My path of realization"',
      hi: name ? `Hi ${name},` : 'Hello,',
      lines: ['The first chapter of your book "My path of realization" is attached, and it stays yours.', 'Read it without hurry and notice what resonates.'],
      link: 'Your book on the site, you can come back to it at any time:',
      open: 'Open my book',
      keep: 'The link is personal: it opens your own book.',
      bye: ['With warmth,', 'Nataly Popovych'],
      why: 'You receive this email because someone asked on natalypopovych.com to send the chapter to this address.',
    },
  }[lang];
  // Where to follow Nataly: YouTube for everyone, Instagram and the Telegram channel for RU/UA.
  const socials = [['YouTube', webOrders.YOUTUBE_URL]];
  if (lang !== 'en') socials.push(['Instagram', webOrders.INSTAGRAM_URL], ['Telegram', webOrders.TELEGRAM_CHANNEL_URL]);
  const follow = { ru: 'Мои соцсети', uk: 'Мої соцмережі', en: 'Follow me' }[lang];
  return {
    subject: L.subject,
    paragraphs: [
      escHtml(L.hi),
      ...L.lines.map(escHtml),
      `${L.link}<br><a href="${escHtml(bookUrl)}" style="color:#765B37">${L.open}</a>`,
      L.keep,
      L.bye.join('<br>'),
      `<span style="font-size:14px;color:#5C567F">${follow}: ${socials.map(([n, u]) => `<a href="${u}" style="color:#765B37">${n}</a>`).join(' · ')}</span>`,
      `<span style="font-size:12px;color:#5C567F">${L.why}</span>`,
    ],
    text: [L.hi, ...L.lines, `${L.link}\n${bookUrl}`, L.keep, L.bye.join('\n'), `${follow}:\n${socials.map(([n, u]) => `${n}: ${u}`).join('\n')}`, L.why].join('\n\n'),
  };
}

const bodygraphs = new Map(); // session id -> png buffer (small cache, cleared on restart)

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
      // Book FIRE: a paid order opens the book; missing chapters 2-5 start again (e.g. after a restart).
      if (s.topic === 'fire' && (s.order_ref || isPaid(s))) {
        if (await markPaid(s)) startChapters(s);
      }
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

  // ---- POST /web/tali/checkout {t, email, consent} — pay for book FIRE (LiqPay) ----
  router.post('/tali/checkout', async (req, res) => {
    if (overLimit(`tali-checkout:${clientIp(req)}`, CHECKOUTS_PER_IP_PER_HOUR)) {
      return res.status(429).json({ error: 'too_many_requests' });
    }
    const b = req.body || {};
    if (b.website) return res.status(400).json({ error: 'bad_request' });
    try {
      const s = await sessionByToken(b.t);
      if (!s || s.topic !== 'fire') return res.status(404).json({ error: 'session_not_found' });
      if (isPaid(s)) return res.json({ paid: true });
      if (!s.archetype || s.archetype.crisis) return res.status(400).json({ error: 'chapter1_first' });
      const email = String(b.email || '').trim().toLowerCase();
      if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'bad_email' });
      if (b.consent !== true) return res.status(400).json({ error: 'consent_required' });
      if (!webOrders.paymentsReady()) return res.status(503).json({ error: 'payments_not_configured' });

      const lang = s.lang;
      // The currency follows the page the person pays on; the book keeps its own language.
      const pageLang = LANGS.includes(b.pageLang) ? b.pageLang : lang;
      const currency = webOrders.currencyFor(pageLang); // UAH everywhere with WayForPay
      if (b.promo && !promoOk(b.promo)) return res.status(400).json({ error: 'bad_promo' });
      const amount = (b.promo ? PROMO_PRICE : bookPrice())[currency];
      const site = siteOriginOf(req);
      const bookUrl = `${site}${lang === 'en' ? '' : `/${lang}`}/book/?t=${encodeURIComponent(s.token)}`;
      let ref = null;
      for (let attempt = 0; attempt < 5 && !ref; attempt++) {
        const r = await pool.query(
          `INSERT INTO orders (order_ref, lang, topic, format, amount, currency, client_name, email, reading_lang,
                               details, consent_text, policy_version)
           VALUES ($1, $2, 'fire', 'book', $3, $4, $5, $6, $2, $7, $8, $9)
           ON CONFLICT (order_ref) DO NOTHING RETURNING order_ref`,
          [webOrders.newRef(), lang, amount, currency, s.name || email.split('@')[0], email,
            JSON.stringify({ bookUrl, taliSession: s.id, ...(b.promo ? { promo: String(b.promo).trim().toUpperCase() } : {}) }), webOrders.CONSENT_TEXTS[lang], webOrders.POLICY_VERSION]
        );
        if (r.rows.length) ref = r.rows[0].order_ref;
      }
      if (!ref) throw new Error('could not create a unique order number');
      await pool.query(`UPDATE tali_sessions SET order_ref = $2, email = $3, updated_at = now() WHERE id = $1`, [s.id, ref, email]);
      const checkout = webOrders.checkoutFields({ lang, topic: 'fire', format: 'book', amount, currency, resultUrl: bookUrl }, ref, site);
      return res.json({ orderRef: ref, amount, currency, checkout });
    } catch (err) {
      console.error('[web/tali/checkout] failed:', err.message);
      return res.status(500).json({ error: 'server_error' });
    }
  });

  // ---- POST /web/tali/chapter-email {t, email, news?, website?: ''} — chapter 1 as a PDF by email ----
  router.post('/tali/chapter-email', async (req, res) => {
    if (overLimit(`mail:${clientIp(req)}`, CHAPTER_MAILS_PER_IP_PER_HOUR)) {
      return res.status(429).json({ error: 'too_many_requests' });
    }
    const b = req.body || {};
    if (b.website) return res.json({ ok: true }); // hidden field filled in: a bot, quietly ignored
    const email = String(b.email || '').trim().toLowerCase();
    if (email.length > 254 || !EMAIL_RE.test(email)) return res.status(400).json({ error: 'bad_email' });
    try {
      const s = await sessionByToken(b.t);
      if (!s || s.topic !== 'fire') return res.status(404).json({ error: 'session_not_found' });
      if (!s.archetype || s.archetype.crisis) return res.status(400).json({ error: 'chapter1_first' });
      // One book can't be used to write to many strangers.
      if (overLimit(`tali-mail:${s.id}`, CHAPTER_MAILS_PER_BOOK_PER_HOUR)) return res.status(429).json({ error: 'too_many_requests' });

      const lang = cleanLang(s.lang);
      const save = (purpose, text) => pool.query(
        'INSERT INTO consents (email, purpose, policy_version, consent_text) VALUES ($1, $2, $3, $4)',
        [email, purpose, MAIL_CONSENT_VERSION, text]
      );
      await save('reading_pdf', MAIL_CONSENTS[lang].chapter);
      if (b.news === true) await save('news', MAIL_CONSENTS[lang].news);

      const pdf = await bookPdf.renderBookPdf({ lang, name: s.name || '', chapters: { 1: s.archetype } });
      const bookUrl = `${siteOriginOf(req)}${lang === 'en' ? '' : `/${lang}`}/book/?t=${encodeURIComponent(s.token)}`;
      await webReading.sendEmail({
        to: email,
        ...chapterLetter(lang, s.name, bookUrl),
        attachments: [{ filename: bookPdf.fileName(lang), content: pdf }],
      });
      // An address already given for a payment stays as it is.
      await pool.query('UPDATE tali_sessions SET email = $2, updated_at = now() WHERE id = $1 AND order_ref IS NULL', [s.id, email]);
      return res.json({ ok: true });
    } catch (err) {
      console.error('[web/tali/chapter-email] failed:', err.message);
      return res.status(500).json({ error: 'server_error' });
    }
  });

  // ---- POST /web/tali/chapter {t, chapter, answers?} — chapter 6 with the reader's answers, or a retry ----
  router.post('/tali/chapter', async (req, res) => {
    const b = req.body || {};
    try {
      const s = await sessionByToken(b.t);
      if (!s || s.topic !== 'fire') return res.status(404).json({ error: 'session_not_found' });
      if (!(await markPaid(s))) return res.status(402).json({ error: 'not_paid' });
      const n = Number(b.chapter);
      if (![2, 3, 4, 5, 6].includes(n)) return res.status(400).json({ error: 'bad_chapter' });
      const sections = s.sections || {};
      if (n === 6 && ![2, 3, 4, 5].every((k) => sections[k])) return res.status(400).json({ error: 'chapters_not_ready' });
      const key = `${s.id}:${n}`;
      if (!sections[n] && !chapterJobs.has(key)) {
        // A reader may ask again after a failure: one more try each time, but never endless.
        if ((chapterFailures.get(key) || 0) >= MAX_CHAPTER_TRIES + 2) return res.status(429).json({ error: 'too_many_tries' });
        generateChapter(s.id, n, n === 6 ? cleanAnswer(b.answers, 4000) : '');
      }
      return res.json(publicState(s));
    } catch (err) {
      console.error('[web/tali/chapter] failed:', err.message);
      return res.status(500).json({ error: 'server_error' });
    }
  });

  // ---- GET /web/tali/price — what the whole book costs right now ----
  router.get('/tali/price', (req, res) => {
    res.set('Cache-Control', 'no-store');
    return res.json({ price: bookPrice() });
  });

  // ---- POST /web/tali/promo {code} — is the promo code valid? -> {ok, price} ----
  router.post('/tali/promo', (req, res) => {
    if (overLimit(`tali-promo:${clientIp(req)}`, 30)) return res.status(429).json({ error: 'too_many_requests' });
    const ok = promoOk((req.body || {}).code);
    return res.json(ok ? { ok: true, price: PROMO_PRICE } : { ok: false });
  });

  // ---- GET /web/tali/book.pdf?t= — the book as a PDF file: the whole book once paid, else chapter 1 ----
  router.get('/tali/book.pdf', async (req, res) => {
    try {
      const s = await sessionByToken(req.query.t);
      if (!s || s.topic !== 'fire' || !s.archetype || s.archetype.crisis) return res.status(404).json({ error: 'not_found' });
      const paid = await markPaid(s);
      const chapters = { 1: s.archetype, ...(paid ? s.sections || {} : {}) };
      let png = null;
      if (paid && chapters[6]) {
        png = bodygraphs.get(s.id) || (await callBodygraph(s.thd_data, { theme: 'site' }).catch(() => null));
        if (png) bodygraphs.set(s.id, png);
      }
      const pdf = await bookPdf.renderBookPdf({ lang: s.lang, name: s.name || '', chapters, bodygraphPng: png });
      res.set('Content-Type', 'application/pdf');
      res.set('Content-Disposition', `attachment; filename="${bookPdf.fileName(s.lang)}"`);
      res.set('Cache-Control', 'no-store');
      return res.send(pdf);
    } catch (err) {
      console.error('[web/tali/book.pdf] failed:', err.message);
      return res.status(500).json({ error: 'server_error' });
    }
  });

  // ---- GET /web/tali/bodygraph?t= — the reader's bodygraph for chapter 6 (paid book only) ----
  router.get('/tali/bodygraph', async (req, res) => {
    try {
      const s = await sessionByToken(req.query.t);
      if (!s || s.topic !== 'fire' || !isPaid(s)) return res.status(404).json({ error: 'not_found' });
      let png = bodygraphs.get(s.id);
      if (!png) {
        png = await callBodygraph(s.thd_data, { theme: 'site' });
        if (bodygraphs.size > 200) bodygraphs.clear();
        bodygraphs.set(s.id, png);
      }
      res.set('Content-Type', 'image/png');
      res.set('Cache-Control', 'private, max-age=86400');
      return res.send(png);
    } catch (err) {
      console.error('[web/tali/bodygraph] failed:', err.message);
      return res.status(500).json({ error: 'server_error' });
    }
  });
}

module.exports = { register, onBookPaid, _test: { chapterLetter, publicState, cleanAnswer, cleanName, cleanGender } };
