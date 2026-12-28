// Checks the site's payment code without a database, letters or real money.
//   node scripts/check-site-payments.js          local checks
//   node scripts/check-site-payments.js --live   also asks WayForPay's page to accept our form,
//                                                with their public test shop (nothing is charged)
const assert = require('assert');
const crypto = require('crypto');
const path = require('path');

process.env.WFP_SITE_MERCHANT = 'test_merch_n1'; // WayForPay's public test shop
process.env.WFP_SITE_SECRET = 'flk3409refn54t54t*FNJRET';
process.env.WFP_SITE_DOMAIN = 'www.market.ua';
process.env.WEB_ALLOWED_ORIGINS = 'https://natalypopovych.com';
process.env.LIQPAY_PUBLIC_KEY = 'pub';
process.env.LIQPAY_PRIVATE_KEY = 'priv';

const orders = {};
const letters = [];
let booksStarted = 0;
const stub = (file, exports) => {
  const id = require.resolve(path.join(__dirname, '..', 'src', file));
  require.cache[id] = { id, filename: id, loaded: true, exports };
};
stub('db', {
  pool: {
    async query(sql, v) {
      if (/^INSERT INTO orders/.test(sql.trim())) {
        orders[v[0]] = { order_ref: v[0], lang: v[1], topic: v[2], format: v[3], amount: String(v[4]), currency: v[5], client_name: v[6], email: v[7], reading_lang: v[8], details: JSON.parse(v[9]), status: 'created', liqpay_status: null, emails_sent_at: null, paid_at: null };
        return { rows: [{ order_ref: v[0] }] };
      }
      const o = orders[v && v[0]];
      if (/emails_sent_at = now/.test(sql)) {
        if (o.emails_sent_at) return { rows: [] };
        o.emails_sent_at = new Date();
        return { rows: [o] };
      }
      if (/UPDATE orders SET liqpay_status/.test(sql)) {
        Object.assign(o, { liqpay_status: v[1], liqpay_payment_id: v[2], status: v[4] || o.status });
        return { rows: [{ ...o }] };
      }
      if (/FROM orders/.test(sql)) return { rows: o ? [{ ...o }] : [] };
      return { rows: [] };
    },
  },
});
const webReading = require('../src/webReading');
webReading.sendEmail = async (m) => { letters.push(m); };
const webTali = require('../src/webTali');
webTali.onBookPaid = async () => { booksStarted += 1; };

const express = require('express');
const app = express();
app.use(express.json());
app.use('/web', require('../src/routes/web'));

const SECRET = process.env.WFP_SITE_SECRET;
const hmac = (s) => crypto.createHmac('md5', SECRET).update(s, 'utf8').digest('hex');
const message = (ref, over = {}) => {
  const p = { merchantAccount: 'test_merch_n1', orderReference: ref, amount: 2250, currency: 'UAH', authCode: '541963', cardPan: '41****8217', transactionStatus: 'Approved', reason: 'Ok', reasonCode: 1100, ...over };
  p.merchantSignature = hmac([p.merchantAccount, p.orderReference, p.amount, p.currency, p.authCode, p.cardPan, p.transactionStatus, p.reasonCode].join(';'));
  return p;
};

(async () => {
  const srv = app.listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = (url, body, type = 'application/json') => fetch(base + url, { method: 'POST', redirect: 'manual', headers: { 'content-type': type, origin: 'https://natalypopovych.com' }, body });
  const order = async (lang) => (await post('/web/order', JSON.stringify({ lang, topic: 'work', format: 'pdf', name: 'Test', email: 'test@example.com', consent: true, persons: [{ date: '1990-05-05', time: '10:00', place: 'Kyiv' }] }))).json();

  const made = {};
  for (const lang of ['uk', 'ru', 'en']) {
    const r = await order(lang);
    made[lang] = r;
    assert.strictEqual(r.amount, 2250, lang);
    assert.strictEqual(r.currency, 'UAH', lang);
    assert.strictEqual(r.checkout.url, 'https://secure.wayforpay.com/pay');
    const back = new URL(r.checkout.fields.returnUrl);
    const res = await post(back.pathname + back.search, 'a=b', 'application/x-www-form-urlencoded');
    assert.strictEqual(res.status, 303);
    assert.strictEqual(res.headers.get('location'), `https://natalypopovych.com${lang === 'en' ? '' : `/${lang}`}/order/thanks/?o=${r.orderRef}`);
  }
  // A real browser comes back from the payment page with that page's origin (or "null").
  const returnPath = new URL(made.uk.checkout.fields.returnUrl);
  for (const origin of ['https://secure.wayforpay.com', 'null']) {
    const h = { 'content-type': 'application/x-www-form-urlencoded', origin };
    const res = await fetch(base + returnPath.pathname + returnPath.search, { method: 'POST', redirect: 'manual', headers: h, body: 'a=b' });
    assert.strictEqual(res.status, 303, `return with origin ${origin}`);
    assert.strictEqual(res.headers.get('access-control-allow-origin'), null);
    const other = await fetch(base + '/web/order', { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: '{}' });
    assert.strictEqual(other.status, 403, `other routes stay closed for ${origin}`);
  }
  const foreign = await post('/web/wayforpay/return?to=https%3A%2F%2Fevil.example%2F', '');
  assert.strictEqual(foreign.headers.get('location'), 'https://natalypopovych.com');

  const ref = made.uk.orderRef;
  const cb = (p, type) => post('/web/wayforpay/callback', JSON.stringify(p), type);
  assert.strictEqual((await cb({ ...message(ref), merchantSignature: 'x' })).status, 400, 'wrong signature');
  assert.strictEqual((await cb({ ...message(ref), amount: 1 })).status, 400, 'changed amount');
  await cb(message(ref, { amount: 1 }));
  assert.strictEqual(orders[ref].status, 'created', 'wrong sum is not a payment');
  await cb(message(ref, { transactionStatus: 'Declined', reasonCode: 1101 }));
  assert.strictEqual(orders[ref].status, 'failed');
  letters.length = 0;
  const ok = await cb(message(ref), 'application/x-www-form-urlencoded');
  const answer = await ok.json();
  assert.strictEqual(answer.status, 'accept');
  assert.strictEqual(answer.signature, hmac(`${ref};accept;${answer.time}`));
  assert.strictEqual(orders[ref].status, 'paid');
  assert.strictEqual(letters.length, 2);
  await cb(message(ref), 'text/plain');
  assert.strictEqual(letters.length, 2, 'letters go once');
  await cb(message(ref, { transactionStatus: 'Declined', reasonCode: 1101 }));
  assert.strictEqual(orders[ref].status, 'paid', 'late decline changes nothing');
  await cb(message(ref, { transactionStatus: 'Refunded' }));
  assert.strictEqual(orders[ref].status, 'refunded');
  // The book starts writing after payment.
  const b = made.ru.orderRef;
  orders[b].topic = 'fire'; orders[b].format = 'book'; orders[b].amount = '455.00';
  await cb(message(b, { amount: 455 }));
  assert.strictEqual(orders[b].status, 'paid');
  assert.strictEqual(booksStarted, 1);

  // LiqPay as before, once the WayForPay keys are taken away.
  delete process.env.WFP_SITE_MERCHANT;
  const l = await order('ru');
  assert.strictEqual(l.currency, 'USD');
  assert.strictEqual(l.amount, 49);
  const data = Buffer.from(JSON.stringify({ order_id: l.orderRef, status: 'success', amount: 49, currency: 'USD', payment_id: 7 })).toString('base64');
  const signature = crypto.createHash('sha1').update(`priv${data}priv`).digest('base64');
  assert.strictEqual((await post('/web/liqpay/callback', new URLSearchParams({ data, signature }).toString(), 'application/x-www-form-urlencoded')).status, 200);
  assert.strictEqual(orders[l.orderRef].status, 'paid');
  console.log('local checks: OK');

  if (process.argv.includes('--live')) {
    for (const spoil of [false, true]) {
      const fields = { ...made.uk.checkout.fields };
      if (spoil) fields.merchantSignature = 'wrong';
      const r = await fetch('https://secure.wayforpay.com/pay?behavior=offline', { method: 'POST', body: new URLSearchParams(fields) });
      console.log(spoil ? 'spoiled signature:' : 'our form:', r.status, (await r.text()).slice(0, 220));
    }
  }
  srv.close();
  process.exit(0);
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
