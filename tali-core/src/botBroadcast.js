// Telegram bot @tali_hd_bot after n8n (19.12.2026).
// Tali moves to the website; the old bot stays as Nataly's way to write to
// its subscribers. New and separate from routes/webhook.js (the unfinished
// Telegram Tali), which is left untouched.
//
//   POST /bot/telegram  — webhook of the real bot: replies with the personality
//                         books and a link to the site, /stop unsubscribes, /start subscribes again,
//                         /myid tells a person their Telegram ID.
//                         For Nataly (ADMIN_TELEGRAM_ID): "post" → any message
//                         (text, photo, video, album…) → preview → "send to all".
//   GET  /bot/admin?key — Nataly's page: counts, "send to me", "send to all",
//                         "connect the bot". Same key as /web/stats (WEB_STATS_KEY).
//
// Settings in Render: TELEGRAM_BOT_TOKEN (the real bot), TELEGRAM_WEBHOOK_SECRET,
// WEB_STATS_KEY, ADMIN_TELEGRAM_ID (Nataly's own ID, for "send to me"),
// BOT_SITE_URL (optional, default https://natalypopovych.com).

const express = require('express');
const crypto = require('crypto');
const { pool } = require('./db');

const router = express.Router();
router.use(express.urlencoded({ extended: false, limit: '64kb' }));

const MAX_TEXT = 3500; // Telegram's cap is 4096; leave room for the /stop line
const SEND_DELAY_MS = 60; // ~16 messages a second, under Telegram's ~30/s limit
const PERSONAL_URL = 'https://t.me/Natalia_Popovych';
const YOUTUBE_URL = 'https://www.youtube.com/@NewEraHuman';

function token() {
  return process.env.TELEGRAM_BOT_TOKEN;
}

function siteUrl(lang) {
  const base = (process.env.BOT_SITE_URL || 'https://natalypopovych.com').replace(/\/+$/, '');
  return lang === 'ua' ? `${base}/uk` : `${base}/ru`;
}

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Returns { ok, code, retryAfter } so a broadcast can tell "blocked the bot" (403)
// from "slow down" (429) from other failures.
async function tg(method, body) {
  try {
    const res = await fetch(`https://api.telegram.org/bot${token()}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: !!data.ok,
      code: res.status,
      result: data.result,
      description: data.description,
      retryAfter: data.parameters && data.parameters.retry_after,
    };
  } catch (err) {
    return { ok: false, code: 0, description: err.message };
  }
}

function langOf(code) {
  const c = String(code || '').toLowerCase();
  return c === 'uk' || c === 'ua' ? 'ua' : 'ru';
}

// The promo line disappears by itself when the code ends (same date as in webTali.js).
function promoLine(text) {
  const until = Date.parse(process.env.WEB_BOOK_PROMO_UNTIL || '2026-12-31T21:59:59Z');
  return Date.now() <= until ? text + '\n\n' : '';
}

// 27.12.2026 (Nataly): Tali writes the personality books on the site now.
const REPLY = {
  ru: (url) =>
    'Привет! Я Тали 🕊\n\n' +
    'Теперь я пишу книги личности: по твоей карте Дизайна Человека и методике Натали Попович.\n\n' +
    'Первая книга «Мой путь реализации» о твоей природной роли, суперсилах и твоём способе зарабатывать. Первая глава в подарок.\n\n' +
    'Начать свою книгу: ' + url + '/books/?book=fire\n\n' +
    promoLine('Промокод ТАЛИ: вся книга за $9.9 вместо $19, до 31 декабря.') +
    'Здесь, в Telegram, Натали присылает новости.\n' +
    'YouTube-канал Натали: ' + YOUTUBE_URL + '\n' +
    'Написать Натали лично: ' + PERSONAL_URL,
  ua: (url) =>
    'Привіт! Я Талі 🕊\n\n' +
    'Тепер я пишу книги особистості: за твоєю картою Дизайну Людини та методикою Наталі Попович.\n\n' +
    'Перша книга «Мій шлях реалізації» про твою природну роль, суперсили і твій спосіб заробляти. Перший розділ у подарунок.\n\n' +
    'Почати свою книгу: ' + url + '/books/?book=fire\n\n' +
    promoLine('Промокод TALI: уся книга за 455 ₴ ($9.9) замість 870 ₴ ($19), до 31 грудня.') +
    'Тут, у Telegram, Наталі надсилає новини.\n' +
    'YouTube-канал Наталі: ' + YOUTUBE_URL + '\n' +
    'Написати Наталі особисто: ' + PERSONAL_URL,
};

const STOPPED = {
  ru: 'Готово, рассылка отключена. Если захотите снова получать новости, отправьте /start 🕊',
  ua: 'Готово, розсилку вимкнено. Якщо захочете знову отримувати новини, надішліть /start 🕊',
};


function verifySecret(req, res, next) {
  const expected = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!expected) return res.status(503).json({ error: 'TELEGRAM_WEBHOOK_SECRET is not set' });
  if (req.get('x-telegram-bot-api-secret-token') !== expected) return res.status(401).json({ error: 'bad secret token' });
  next();
}

// ---- webhook of the real bot ----
function isAdmin(id) {
  const me = process.env.ADMIN_TELEGRAM_ID;
  return !!me && String(id) === String(me).trim();
}

function copyBody(chatId, row) {
  const ids = (row.message_ids || []).map(Number).sort((a, b) => a - b);
  return ids.length > 1
    ? ['copyMessages', { chat_id: chatId, from_chat_id: row.from_chat_id, message_ids: ids }]
    : ['copyMessage', { chat_id: chatId, from_chat_id: row.from_chat_id, message_id: ids[0] }];
}

async function recipientsCount() {
  const me = process.env.ADMIN_TELEGRAM_ID || '0';
  const { rows } = await pool.query(
    'SELECT count(*)::int AS n FROM bot_subscribers WHERE unsubscribed_at IS NULL AND blocked_at IS NULL AND telegram_id <> $1',
    [me]
  );
  return rows[0].n;
}

// Shows Nataly her post exactly as people will get it, then asks "send to all?".
async function showPreview(id, chatId) {
  const { rows } = await pool.query(
    "UPDATE bot_broadcasts SET status = 'draft' WHERE id = $1 AND status IN ('waiting', 'draft') RETURNING *",
    [id]
  );
  if (!rows[0] || !(rows[0].message_ids || []).length) return;
  const [method, body] = copyBody(chatId, rows[0]);
  await tg(method, body);
  const n = await recipientsCount();
  await tg('sendMessage', {
    chat_id: chatId,
    text: `👆 Так сообщение увидят подписчики.\nОтправить всем (${n} чел.)?`,
    reply_markup: { inline_keyboard: [[
      { text: '✅ Отправить всем', callback_data: `bc_send:${id}` },
      { text: '❌ Отмена', callback_data: `bc_cancel:${id}` },
    ]] },
  });
}

async function adminCallback(cb, chatId) {
  const m = /^bc_(send|cancel):(\d+)$/.exec(cb.data || '');
  if (!m) return false;
  // Remove the buttons so the same post can't be sent twice by a double tap.
  if (cb.message) await tg('editMessageReplyMarkup', { chat_id: chatId, message_id: cb.message.message_id, reply_markup: { inline_keyboard: [] } });
  const id = Number(m[2]);
  if (m[1] === 'cancel') {
    await pool.query("UPDATE bot_broadcasts SET status = 'cancelled' WHERE id = $1 AND status IN ('waiting', 'draft')", [id]);
    await tg('sendMessage', { chat_id: chatId, text: 'Отменено. Чтобы начать заново, напишите post.' });
    return true;
  }
  if (running) {
    await tg('sendMessage', { chat_id: chatId, text: 'Предыдущая рассылка ещё идёт. Подождите отчёт и нажмите ещё раз (напишите post заново).' });
    return true;
  }
  const { rows } = await pool.query(
    "UPDATE bot_broadcasts SET status = 'running', created_at = now() WHERE id = $1 AND status = 'draft' RETURNING *",
    [id]
  );
  if (!rows[0]) {
    await tg('sendMessage', { chat_id: chatId, text: 'Эта рассылка уже отправлена или отменена.' });
    return true;
  }
  await tg('sendMessage', { chat_id: chatId, text: 'Рассылка началась 🕊 Когда закончится, пришлю отчёт.' });
  runBroadcast(id, { copy: rows[0] }, chatId);
  return true;
}

// Nataly's own messages. Returns true when handled here.
async function adminMessage(msg, chatId, text) {
  if (text === 'post' || text === 'пост' || text === '/post') {
    await pool.query("UPDATE bot_broadcasts SET status = 'cancelled' WHERE status IN ('waiting', 'draft')");
    await pool.query("INSERT INTO bot_broadcasts (status, from_chat_id) VALUES ('waiting', $1)", [chatId]);
    await tg('sendMessage', {
      chat_id: chatId,
      text: 'Пришлите сообщение для рассылки: текст, фото или видео с подписью, голосовое, кружок или альбом.\nЯ покажу, как его увидят подписчики, и спрошу, отправлять ли.\n\nОтменить: /cancel',
    });
    return true;
  }
  if (text === '/cancel') {
    await pool.query("UPDATE bot_broadcasts SET status = 'cancelled' WHERE status IN ('waiting', 'draft')");
    await tg('sendMessage', { chat_id: chatId, text: 'Отменено.' });
    return true;
  }
  if (text.startsWith('/')) return false; // /start, /myid, /stop are never content of a post
  const waiting = (await pool.query(
    "SELECT id FROM bot_broadcasts WHERE status = 'waiting' AND created_at > now() - interval '1 hour' ORDER BY id DESC LIMIT 1"
  )).rows[0];
  if (!waiting) return false;

  if (msg.media_group_id) {
    // An album arrives as several messages in a row: collect them, show the preview once.
    const { rows } = await pool.query(
      `UPDATE bot_broadcasts SET from_chat_id = $2, media_group_id = coalesce(media_group_id, $3),
         message_ids = array_append(coalesce(message_ids, '{}'), $4::bigint)
       WHERE id = $1 AND (media_group_id IS NULL OR media_group_id = $3)
       RETURNING cardinality(message_ids) AS n`,
      [waiting.id, chatId, msg.media_group_id, msg.message_id]
    );
    if (rows[0] && rows[0].n === 1) setTimeout(() => showPreview(waiting.id, chatId).catch((e) => console.error('[bot] preview', e)), 2500);
    return true;
  }
  await pool.query(
    'UPDATE bot_broadcasts SET from_chat_id = $2, message_ids = ARRAY[$3::bigint] WHERE id = $1',
    [waiting.id, chatId, msg.message_id]
  );
  await showPreview(waiting.id, chatId);
  return true;
}

router.post('/telegram', verifySecret, async (req, res) => {
  const update = req.body || {};
  try {
    const msg = update.message;
    const cb = update.callback_query;
    const from = (msg && msg.from) || (cb && cb.from);
    const chatId = (msg && msg.chat && msg.chat.id) || (cb && cb.message && cb.message.chat && cb.message.chat.id);
    if (!from || !chatId || (msg && msg.chat && msg.chat.type !== 'private')) return res.json({ ok: true });
    if (cb) await tg('answerCallbackQuery', { callback_query_id: cb.id });

    const text = ((msg && msg.text) || '').trim().toLowerCase();
    const fresh = langOf(from.language_code);
    // Keeps the language we already know (imported from Airtable) over Telegram's guess.
    const { rows } = await pool.query(
      `INSERT INTO bot_subscribers (telegram_id, lang, source, last_seen_at) VALUES ($1, $2, 'bot', now())
       ON CONFLICT (telegram_id) DO UPDATE SET last_seen_at = now(), blocked_at = NULL,
         lang = coalesce(bot_subscribers.lang, EXCLUDED.lang)
       RETURNING lang`,
      [from.id, fresh]
    );
    const lang = langOf(rows[0] && rows[0].lang);

    if (isAdmin(from.id)) {
      const done = cb ? await adminCallback(cb, chatId) : await adminMessage(msg, chatId, text);
      if (done) return res.json({ ok: true });
    }

    if (text === '/stop') {
      await pool.query('UPDATE bot_subscribers SET unsubscribed_at = now() WHERE telegram_id = $1', [from.id]);
      await tg('sendMessage', { chat_id: chatId, text: STOPPED[lang] });
    } else if (text === '/myid') {
      await tg('sendMessage', { chat_id: chatId, text: String(from.id) });
    } else if (isAdmin(from.id) && !text.startsWith('/start')) {
      await tg('sendMessage', { chat_id: chatId, text: 'Чтобы сделать рассылку, напишите post.' });
    } else {
      if (text.startsWith('/start')) {
        await pool.query('UPDATE bot_subscribers SET unsubscribed_at = NULL WHERE telegram_id = $1', [from.id]);
      }
      await tg('sendMessage', {
        chat_id: chatId,
        text: REPLY[lang](siteUrl(lang)),
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      });
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('[bot] webhook failed', err);
    res.json({ ok: false }); // 200 anyway: Telegram retries non-200 forever
  }
});

// ---- Nataly's page ----
function sameSecret(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function keyOk(k) {
  const key = process.env.WEB_STATS_KEY;
  return !!key && key.length >= 12 && sameSecret(k || '', key);
}

function backTo(res, key, note) {
  res.redirect(303, `/bot/admin?key=${encodeURIComponent(key)}&note=${encodeURIComponent(note)}`);
}

function messageFor(lang, textRu, textUa) {
  const body = lang === 'ua' && textUa ? textUa : textRu;
  return escapeHtml(body); // no /stop line: Nataly's choice, people can stop the bot themselves
}

let running = false; // one broadcast at a time

// payload: { copy: row } (post from Telegram, any media) or { textRu, textUa } (from the page).
async function runBroadcast(id, payload, reportTo) {
  running = true;
  let sent = 0, blocked = 0, failed = 0, total = 0;
  try {
    const me = process.env.ADMIN_TELEGRAM_ID || '0';
    const { rows } = await pool.query(
      'SELECT telegram_id, lang FROM bot_subscribers WHERE unsubscribed_at IS NULL AND blocked_at IS NULL AND telegram_id <> $1 ORDER BY telegram_id',
      [me]
    );
    total = rows.length;
    await pool.query('UPDATE bot_broadcasts SET total = $2 WHERE id = $1', [id, total]);
    for (const r of rows) {
      const [method, body] = payload.copy
        ? copyBody(r.telegram_id, payload.copy)
        : ['sendMessage', { chat_id: r.telegram_id, text: messageFor(langOf(r.lang), payload.textRu, payload.textUa), parse_mode: 'HTML', disable_web_page_preview: true }];
      let out = await tg(method, body);
      if (!out.ok && out.code === 429) {
        await sleep(((out.retryAfter || 5) + 1) * 1000);
        out = await tg(method, body);
      }
      if (out.ok) sent++;
      else if (out.code === 403 || (out.code === 400 && /chat not found|user is deactivated/i.test(out.description || ''))) {
        blocked++;
        await pool.query('UPDATE bot_subscribers SET blocked_at = now() WHERE telegram_id = $1', [r.telegram_id]);
      } else {
        failed++;
        console.error('[bot] broadcast send failed', r.telegram_id, out.code, out.description);
      }
      if ((sent + blocked + failed) % 20 === 0) {
        await pool.query('UPDATE bot_broadcasts SET sent = $2, blocked = $3, failed = $4 WHERE id = $1', [id, sent, blocked, failed]);
      }
      await sleep(SEND_DELAY_MS);
    }
    await pool.query(
      "UPDATE bot_broadcasts SET sent = $2, blocked = $3, failed = $4, status = 'done', finished_at = now() WHERE id = $1",
      [id, sent, blocked, failed]
    );
    if (reportTo) {
      await tg('sendMessage', {
        chat_id: reportTo,
        text: `Рассылка готова ✅\nДоставлено: ${sent} из ${total}` +
          (blocked ? `\nЗаблокировали бота: ${blocked} (им больше не пишем)` : '') +
          (failed ? `\nНе доставлено по другой причине: ${failed}` : ''),
      });
    }
  } catch (err) {
    console.error('[bot] broadcast crashed', err);
    await pool.query(
      "UPDATE bot_broadcasts SET sent = $2, blocked = $3, failed = $4, status = 'error', finished_at = now() WHERE id = $1",
      [id, sent, blocked, failed]
    ).catch(() => {});
    if (reportTo) await tg('sendMessage', { chat_id: reportTo, text: `Рассылка остановилась с ошибкой. Успели доставить: ${sent} из ${total}.` });
  } finally {
    running = false;
  }
}

router.get('/admin', async (req, res) => {
  const key = req.query.key || '';
  if (!keyOk(key)) return res.status(404).send('Not found');
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex, nofollow');
  res.set('Referrer-Policy', 'no-referrer');

  let counts = null, history = [], tableMissing = false;
  try {
    counts = (await pool.query(`SELECT
        count(*) FILTER (WHERE unsubscribed_at IS NULL AND blocked_at IS NULL)::int AS active,
        count(*) FILTER (WHERE unsubscribed_at IS NOT NULL)::int AS stopped,
        count(*) FILTER (WHERE blocked_at IS NOT NULL AND unsubscribed_at IS NULL)::int AS blocked,
        count(*) FILTER (WHERE lang = 'ua' AND unsubscribed_at IS NULL AND blocked_at IS NULL)::int AS ua,
        count(*)::int AS all_people
      FROM bot_subscribers`)).rows[0];
    history = (await pool.query(
      "SELECT id, created_at, status, total, sent, blocked, failed, coalesce(left(text_ru, 80), 'пост из Telegram') AS preview FROM bot_broadcasts WHERE status NOT IN ('waiting', 'draft', 'cancelled') ORDER BY id DESC LIMIT 10"
    )).rows;
  } catch (err) {
    tableMissing = true;
  }

  const k = escapeHtml(key);
  const note = req.query.note ? `<p class="note">${escapeHtml(req.query.note)}</p>` : '';
  const STATUS = { running: 'идёт отправка…', done: 'готово', error: 'остановилась с ошибкой' };
  const fmt = (d) => new Date(d).toLocaleString('ru-RU', { timeZone: 'Europe/Stockholm', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const hist = history.map((h) =>
    `<tr><td>${escapeHtml(fmt(h.created_at))}</td><td>${escapeHtml(h.preview)}</td><td>${escapeHtml(STATUS[h.status] || h.status)}<br>${h.sent} из ${h.total}${h.blocked ? `, заблокировали бота: ${h.blocked}` : ''}${h.failed ? `, ошибок: ${h.failed}` : ''}</td></tr>`
  ).join('');

  res.type('html').send(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>Рассылка в Telegram-боте</title>
<style>body{margin:0;background:#F7F2EA;color:#2A2559;font:16px/1.5 Helvetica,Arial,sans-serif}main{max-width:640px;margin:0 auto;padding:24px 16px}
h1{font-size:26px;margin:0 0 4px}h2{font-size:18px;margin:28px 0 8px}.muted{color:#5C567F;font-size:14px}
.big{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin-top:16px}.big div{background:#EFE7DA;border-radius:12px;padding:12px}
.big b{display:block;font-size:28px}textarea{width:100%;box-sizing:border-box;min-height:160px;font:inherit;padding:10px;border:1px solid #D9C8AE;border-radius:10px}
button{font:inherit;padding:10px 16px;border-radius:10px;border:0;background:#2A2559;color:#fff;cursor:pointer;margin:6px 6px 0 0}button.light{background:#EFE7DA;color:#2A2559}
.note{background:#E4EFD9;border-radius:10px;padding:10px 12px}table{width:100%;border-collapse:collapse;font-size:14px}td{padding:6px 4px;border-bottom:1px solid #D9C8AE;vertical-align:top}</style></head>
<body><main><h1>Рассылка в Telegram-боте</h1>${note}
${tableMissing ? '<p class="note">Таблицы рассылки ещё нет в базе — нужен SQL (шаг с таблицами).</p>' : `
<div class="big"><div><b>${counts.active}</b>получат рассылку</div><div><b>${counts.ua}</b>из них на украинском</div><div><b>${counts.stopped}</b>отписались (/stop)</div><div><b>${counts.blocked}</b>заблокировали бота</div></div>`}
<h2>Новое сообщение</h2>
<form method="post" action="/bot/send">
<input type="hidden" name="key" value="${k}">
<p class="muted">Текст на русском (получат все, у кого русский или язык не указан):</p>
<textarea name="text_ru" maxlength="${MAX_TEXT}" required></textarea>
<p class="muted">Текст на украинском (необязательно; если пусто — украиноязычные получат русский текст):</p>
<textarea name="text_ua" maxlength="${MAX_TEXT}"></textarea>
<button name="to" value="me" class="light">Отправить только мне</button>
<button name="to" value="all" onclick="return confirm('Отправить это сообщение всем подписчикам? Отменить потом будет нельзя.')">Отправить всем</button>
</form>
<h2>Прошлые рассылки</h2><table>${hist || '<tr><td>пока нет</td></tr>'}</table>
<h2>Бот</h2>
<form method="post" action="/bot/connect"><input type="hidden" name="key" value="${k}">
<button name="do" value="check" class="light">Проверить, какой бот подключён</button>
<button name="do" value="connect" onclick="return confirm('Подключить бота к этой странице? Он начнёт отвечать людям ссылкой на сайт.')">Подключить бота</button></form>
<p class="muted">«Отправить только мне» и рассылка прямо из Telegram (слово post в боте) работают, когда в Render задан ADMIN_TELEGRAM_ID. Свой номер можно узнать, написав боту /myid.</p>
</main></body></html>`);
});

router.post('/send', async (req, res) => {
  const key = (req.body && req.body.key) || '';
  if (!keyOk(key)) return res.status(404).send('Not found');
  const textRu = String(req.body.text_ru || '').trim().slice(0, MAX_TEXT);
  const textUa = String(req.body.text_ua || '').trim().slice(0, MAX_TEXT);
  if (!textRu) return backTo(res, key, 'Нужен текст на русском.');

  if (req.body.to === 'me') {
    const me = process.env.ADMIN_TELEGRAM_ID;
    if (!me) return backTo(res, key, 'В Render не задан ADMIN_TELEGRAM_ID. Напишите боту /myid и вставьте этот номер в Render.');
    const a = await tg('sendMessage', { chat_id: me, text: messageFor('ru', textRu, textUa), parse_mode: 'HTML', disable_web_page_preview: true });
    let b = { ok: true };
    if (textUa) b = await tg('sendMessage', { chat_id: me, text: messageFor('ua', textRu, textUa), parse_mode: 'HTML', disable_web_page_preview: true });
    return backTo(res, key, a.ok && b.ok
      ? 'Отправлено вам в Telegram' + (textUa ? ' (оба варианта: русский и украинский).' : '.')
      : 'Не получилось отправить: ' + (a.description || b.description || 'ошибка Telegram') + '. Проверьте, что вы писали этому боту и что ADMIN_TELEGRAM_ID верный.');
  }

  if (req.body.to !== 'all') return backTo(res, key, 'Не понятно, кому отправлять.');
  if (running) return backTo(res, key, 'Предыдущая рассылка ещё идёт. Подождите и обновите страницу.');
  const { rows } = await pool.query('INSERT INTO bot_broadcasts (text_ru, text_ua) VALUES ($1, $2) RETURNING id', [textRu, textUa || null]);
  runBroadcast(rows[0].id, { textRu, textUa }); // in the background; progress is on the page
  backTo(res, key, 'Рассылка началась. Обновите страницу через минуту, чтобы увидеть результат.');
});

router.post('/connect', async (req, res) => {
  const key = (req.body && req.body.key) || '';
  if (!keyOk(key)) return res.status(404).send('Not found');
  if (!token()) return backTo(res, key, 'В Render не задан TELEGRAM_BOT_TOKEN.');
  const me = await tg('getMe', {});
  if (!me.ok) return backTo(res, key, 'Telegram не принял токен бота. Проверьте TELEGRAM_BOT_TOKEN в Render.');
  const name = '@' + me.result.username;

  if (req.body.do === 'connect') {
    const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
    if (!secret) return backTo(res, key, 'В Render не задан TELEGRAM_WEBHOOK_SECRET (любая длинная строка из букв и цифр).');
    const url = `https://${req.get('host')}/bot/telegram`;
    const set = await tg('setWebhook', { url, secret_token: secret, allowed_updates: ['message', 'callback_query'] });
    return backTo(res, key, set.ok ? `Бот ${name} подключён. Напишите ему /start, чтобы проверить.` : 'Не получилось подключить: ' + (set.description || 'ошибка Telegram'));
  }

  const info = await tg('getWebhookInfo', {});
  const url = (info.result && info.result.url) || '';
  const where = !url ? 'никуда не подключён (поэтому молчит)'
    : url.endsWith('/bot/telegram') ? 'подключён к этой странице ✅'
    : 'подключён к другому адресу (старый n8n или тестовая Тали)';
  backTo(res, key, `Токен в Render принадлежит боту ${name}. Сейчас бот ${where}.`);
});

module.exports = router;
