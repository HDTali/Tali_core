// WayForPay for the website (28.12.2026): LiqPay refused to activate the merchant.
// Separate from the bot's subscription (src/wayforpayInvoice.js, /webhooks/wayforpay), which is untouched.
//
// Flow: /web/order or /web/tali/checkout returns form fields -> the browser posts them to
// WayForPay's own page -> WayForPay calls POST /web/wayforpay/callback (signature checked)
// -> the order is marked paid. The person comes back through /web/wayforpay/return, because
// WayForPay returns with a POST and the static site can only answer a GET.
//
// Keys only in environment variables (Render): WFP_SITE_MERCHANT, WFP_SITE_SECRET. They belong to
// the shop registered for natalypopovych.com, not to the bot's shop. While they are set, the site
// pays through WayForPay; without them LiqPay works as before.
// WayForPay charges in UAH only: https://wiki.wayforpay.com/view/852102

const { verifyCallbackSignature, signResponse, signInvoiceRequest } = require('./wayforpaySignature');

const PAY_URL = 'https://secure.wayforpay.com/pay';
const CORE_URL = (process.env.WEB_CORE_URL || 'https://tali-core-identity-billing.onrender.com').replace(/\/$/, '');

function config() {
  const account = (process.env.WFP_SITE_MERCHANT || '').trim();
  const secret = (process.env.WFP_SITE_SECRET || '').trim();
  const domain = (process.env.WFP_SITE_DOMAIN || 'natalypopovych.com').trim();
  return account && secret ? { account, secret, domain } : null;
}

const enabled = () => !!config();

/** What the browser posts to WayForPay's page. Same shape as LiqPay's answer, plus `fields`. */
function checkoutFields({ amount, currency, lang, productName, ref, backUrl }) {
  const c = config();
  if (!c) return null;
  if (currency !== 'UAH') throw new Error('WayForPay charges in UAH only');
  const orderDate = Math.floor(Date.now() / 1000);
  const merchantSignature = signInvoiceRequest(
    { merchantAccount: c.account, merchantDomainName: c.domain, orderReference: ref, orderDate, amount, currency, productName, productCount: 1, productPrice: amount },
    c.secret
  );
  return {
    url: PAY_URL,
    test: false,
    fields: {
      merchantAccount: c.account,
      merchantAuthType: 'SimpleSignature',
      merchantDomainName: c.domain,
      merchantTransactionSecureType: 'AUTO',
      merchantSignature,
      language: { uk: 'UA', ru: 'RU', en: 'EN' }[lang] || 'UA',
      returnUrl: `${CORE_URL}/web/wayforpay/return?to=${encodeURIComponent(backUrl)}`,
      serviceUrl: `${CORE_URL}/web/wayforpay/callback`,
      orderReference: ref,
      orderDate: String(orderDate),
      amount: String(amount),
      currency,
      'productName[]': productName,
      'productPrice[]': String(amount),
      'productCount[]': '1',
    },
  };
}

/** WayForPay may send the JSON under any content type, even as the name of a form field. */
function parseBody(body) {
  if (body && typeof body === 'object') return body;
  const raw = String(body || '');
  const tries = [() => raw, () => [...new URLSearchParams(raw).keys()][0], () => decodeURIComponent(raw)];
  for (const t of tries) {
    try {
      const v = JSON.parse(t());
      if (v && typeof v === 'object') return v;
    } catch {
      // try the next form
    }
  }
  return null;
}

/** The payment, or null if it isn't ours or the signature is wrong. */
function readCallback(body) {
  const c = config();
  const p = parseBody(body);
  if (!c || !p || p.merchantAccount !== c.account || typeof p.merchantSignature !== 'string') return null;
  return verifyCallbackSignature(p, c.secret) ? p : null;
}

/** WayForPay status -> our order status (null = still in progress). */
function statusFrom(s) {
  if (s === 'Approved') return 'paid';
  if (s === 'Declined' || s === 'Expired') return 'failed';
  if (s === 'Refunded' || s === 'Voided') return 'refunded';
  return null;
}

/** Without this signed answer WayForPay repeats the message for four days. */
function accept(ref) {
  const time = Math.floor(Date.now() / 1000);
  return { orderReference: ref, status: 'accept', time, signature: signResponse(ref, 'accept', time, config().secret) };
}

module.exports = { enabled, checkoutFields, parseBody, readCallback, statusFrom, accept };
