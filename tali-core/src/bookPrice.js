// Price of book FIRE, the only place it is decided (28.12.2026, Nataly): $9.9 for everyone,
// without a code, until 31.01.2027 23:59 Kyiv time, then $19 again by itself.
// Checkout, the site (GET /web/tali/price, book state) and the bot greeting all read it here.
// The end can be moved in Render: WEB_BOOK_SALE_UNTIL (ISO date).

const FULL_PRICE = { USD: 19, UAH: 870 };
const SALE_PRICE = { USD: 9.9, UAH: 455 };
const SALE_UNTIL = Date.parse(process.env.WEB_BOOK_SALE_UNTIL || '') || Date.parse('2027-01-31T21:59:59Z');

const saleOn = (now = Date.now()) => now <= SALE_UNTIL;

/** {USD, UAH}, and during the sale also old: {USD, UAH} and until: ISO date. */
function bookPrice(now = Date.now()) {
  return saleOn(now) ? { ...SALE_PRICE, old: FULL_PRICE, until: new Date(SALE_UNTIL).toISOString() } : { ...FULL_PRICE };
}

module.exports = { bookPrice, saleOn, SALE_PRICE, FULL_PRICE };
