// Book FIRE "My path of realization" as a PDF file (19.12.2026): the paid book, read on the
// site, also downloads as a real file. Cover like the site, cream book pages, the same
// order as on the site: chapters 1-6, bodygraph and diary in chapter 6, then the series.
// Pictures are in assets/book (made from the site's public/books/*.webp).

const path = require('path');
const PDFDocument = require('pdfkit');

const FONT_DIR = path.join(__dirname, '..', 'assets', 'fonts');
const IMG_DIR = path.join(__dirname, '..', 'assets', 'book');
const img = (n) => path.join(IMG_DIR, n);

const C = {
  page: '#fbf7f0',
  ink: '#1c1a2e',
  navy: '#2a2559',
  soft: '#5a5578',
  bronze: '#8a5a22',
  gold: '#c98a3a',
  sand: '#f1e2c4',
  cover: '#2a0e0c',
  coverText: '#f3cfa8',
  coverSub: '#e7a77a',
};

const UI = {
  ru: {
    series: 'THE ART OF BEING YOU', element: 'ELEMENT 01 · FIRE', title: 'Мой путь реализации', sub: 'Огонь. Твоя способность творить.', brand: 'NEW ERA HUMAN',
    ordinals: ['Глава первая', 'Глава вторая', 'Глава третья', 'Глава четвёртая', 'Глава пятая', 'Глава шестая'],
    chapters: ['Моя природная роль', 'Мои природные способности и суперсилы', 'Где я теряю свой потенциал', 'Мой способ реализации и заработка', 'Мои условия для раскрытия потенциала', 'Моя персональная карта реализации'],
    example: 'Пример из твоей жизни', discovery: 'Главное открытие главы', discovery6: 'Твои ответы и твоя карта', questions: 'Вопросы для самонаблюдения',
    toc: 'Содержание', tocHere: 'в этом файле', tocLater: 'в полной книге', for: 'Книга написана для',
    way1: 'Продолжить путь исследователя и собрать все элементы своей уникальности',
    books: [['crystal-water.png', 'Вода · «Я в отношениях»', 'Как ты соединяешься с людьми: близость, чувства, границы и партнёрство, в котором тебе не нужно подстраиваться.'], ['crystal-earth.png', 'Земля · «Мои тени и моя сила»', 'Где ты теряешь силы и где твоя опора: тени, страхи и то, как они превращаются в силу.'], ['crystal-air.png', 'Воздух · «Я в ресурсе»', 'Твоя энергия, тело и здоровье: откуда ты берёшь силы и как их беречь.']],
    gift: ['Истина · подарок', 'Собрав все элементы, ты получишь подарок: личную 30-минутную встречу с Натали.'],
    way2: ['Продолжить путь с проводником', 'Если хочется глубины уже сейчас, Натали ведёт личную работу. Все варианты работы с ней:'],
    site: 'https://natalypopovych.com/ru#readings', file: 'Moy-put-realizacii.pdf',
  },
  uk: {
    series: 'THE ART OF BEING YOU', element: 'ELEMENT 01 · FIRE', title: 'Твій шлях реалізації', sub: 'Вогонь. Твоя здатність творити.', brand: 'NEW ERA HUMAN',
    ordinals: ['Розділ перший', 'Розділ другий', 'Розділ третій', 'Розділ четвертий', "Розділ п'ятий", 'Розділ шостий'],
    chapters: ['Моя природна роль', 'Мої природні здібності та суперсили', 'Де я втрачаю свій потенціал', 'Мій спосіб реалізації та заробітку', 'Мої умови для розкриття потенціалу', 'Моя персональна карта реалізації'],
    example: 'Приклад із твого життя', discovery: 'Головне відкриття розділу', discovery6: 'Твої відповіді і твоя карта', questions: 'Запитання для самоспостереження',
    toc: 'Зміст', tocHere: 'у цьому файлі', tocLater: 'у повній книзі', for: 'Книга написана для',
    way1: 'Продовжити шлях дослідника і зібрати всі елементи своєї унікальності',
    books: [['crystal-water.png', 'Вода · «Я у стосунках»', 'Як ти поєднуєшся з людьми: близькість, почуття, межі й партнерство, у якому не треба підлаштовуватися.'], ['crystal-earth.png', 'Земля · «Мої тіні та моя сила»', 'Де ти втрачаєш сили і де твоя опора: тіні, страхи і те, як вони перетворюються на силу.'], ['crystal-air.png', 'Повітря · «Я в ресурсі»', "Твоя енергія, тіло і здоров'я: звідки ти береш сили і як їх берегти."]],
    gift: ['Істина · подарунок', 'Зібравши всі елементи, ти отримаєш подарунок: особисту 30-хвилинну зустріч із Наталі.'],
    way2: ['Продовжити шлях із провідником', 'Якщо хочеться глибини вже зараз, Наталі веде особисту роботу. Усі варіанти роботи з нею:'],
    site: 'https://natalypopovych.com/uk#readings', file: 'Tvij-shlyakh-realizacii.pdf',
  },
  en: {
    series: 'THE ART OF BEING YOU', element: 'ELEMENT 01 · FIRE', title: 'My path of realization', sub: 'Fire. Your power to create.', brand: 'NEW ERA HUMAN',
    ordinals: ['Chapter one', 'Chapter two', 'Chapter three', 'Chapter four', 'Chapter five', 'Chapter six'],
    chapters: ['My natural role', 'My natural gifts and superpowers', 'Where I lose my potential', 'My way of realization and earning', 'My conditions for unfolding my potential', 'My personal map of realization'],
    example: 'An example from your life', discovery: 'The main discovery of the chapter', discovery6: 'Your answers and your chart', questions: 'Questions to notice in yourself',
    toc: 'Contents', tocHere: 'in this file', tocLater: 'in the full book', for: 'Written for',
    way1: "Continue the explorer's path and gather all the elements of your uniqueness",
    books: [['crystal-water.png', 'Water · "Me in relationships"', "How you connect with people: closeness, feelings, boundaries and a partnership where you don't have to adjust."], ['crystal-earth.png', 'Earth · "My shadows and my strength"', 'Where you lose strength and where your support is: shadows, fears and how they turn into strength.'], ['crystal-air.png', 'Air · "Me in my resource"', 'Your energy, body and health: where your strength comes from and how to keep it.']],
    gift: ['Truth · a gift', 'When you gather all the elements, you get a gift: a personal 30-minute meeting with Nataly.'],
    way2: ['Continue the path with a guide', 'If you want depth right now, Nataly works with people personally. All the ways to work with her:'],
    site: 'https://natalypopovych.com/#readings', file: 'My-path-of-realization.pdf',
  },
};

const paras = (t) => String(t || '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
const SITE_LINK = /\s*(https?:\/\/)?natalypopovych\.com\/?(ru|uk)?\/?#readings\.?/g;

function fileName(lang) {
  return (UI[lang] || UI.ru).file;
}

/** chapters: {1: {...}, 2: {...}, ...}; answers: {1: 'text', ...} (optional). Resolves to a Buffer. */
function renderBookPdf({ lang = 'ru', name = '', chapters, bodygraphPng = null, answers = {} }) {
  const ui = UI[lang] || UI.ru;
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margins: { top: 64, bottom: 64, left: 62, right: 62 }, bufferPages: true, autoFirstPage: false, info: { Title: ui.title, Author: 'Nataly Popovych' } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.registerFont('serif', path.join(FONT_DIR, 'CormorantGaramond-Medium.ttf'));
    doc.registerFont('serif-bold', path.join(FONT_DIR, 'CormorantGaramond-SemiBold.ttf'));
    doc.registerFont('serif-italic', path.join(FONT_DIR, 'CormorantGaramond-MediumItalic.ttf'));
    doc.registerFont('sans', path.join(FONT_DIR, 'Manrope-Regular.ttf'));
    doc.registerFont('sans-semi', path.join(FONT_DIR, 'Manrope-SemiBold.ttf'));
    doc.registerFont('sans-bold', path.join(FONT_DIR, 'Manrope-Bold.ttf'));

    let cream = false; // cream background on book pages (not on the cover)
    doc.on('pageAdded', () => {
      if (!cream) return;
      const { width: W, height: H } = doc.page;
      doc.save().rect(0, 0, W, H).fill(C.page).restore();
      doc.save().rect(0, 0, W, 5).fill(C.gold).restore();
    });

    // ---- Cover ----
    doc.addPage({ margin: 0 });
    const W = doc.page.width;
    const H = doc.page.height;
    doc.rect(0, 0, W, H).fill(C.cover);
    try {
      doc.image(img('bg-fire.jpg'), 0, 0, { cover: [W, H], align: 'center', valign: 'center' });
    } catch {}
    doc.save().rect(18, 18, W - 36, H - 36).lineWidth(0.6).strokeOpacity(0.45).strokeColor('#e0875a').stroke().restore();
    doc.font('sans-semi').fontSize(13).fillColor(C.coverText).text(ui.series, 0, 70, { width: W, align: 'center', characterSpacing: 2.6 });
    doc.font('sans').fontSize(10).fillColor(C.coverSub).text(ui.element, 0, 94, { width: W, align: 'center', characterSpacing: 3 });
    const cx = W / 2;
    const cy = 250;
    doc.save().circle(cx, cy, 96).lineWidth(0.5).strokeColor('#e0875a').stroke().restore();
    doc.save().circle(cx, cy, 70).lineWidth(0.8).strokeColor('#e0875a').stroke().restore();
    doc.image(img('crystal-fire-lg.png'), cx - 62, cy - 62, { width: 124, height: 124 });
    doc.font('serif').fontSize(44).fillColor('#ffe3c6').text(ui.title, 60, 420, { width: W - 120, align: 'center', lineGap: -4 });
    doc.font('serif-italic').fontSize(16).fillColor(C.coverSub).text(ui.sub, 60, doc.y + 14, { width: W - 120, align: 'center' });
    doc.font('serif').fontSize(19).fillColor('#ffe3c6').text('by Nataly Popovych', 60, doc.y + 20, { width: W - 120, align: 'center' });
    if (name) doc.font('sans').fontSize(11).fillColor(C.coverText).text(`${ui.for} ${name}`, 60, doc.y + 30, { width: W - 120, align: 'center' });
    doc.font('sans-semi').fontSize(10).fillColor(C.coverText).text(ui.brand, 0, H - 80, { width: W, align: 'center', characterSpacing: 3.4 });

    cream = true;
    const L = 62;
    const CW = W - 124;
    const bottom = () => doc.page.height - doc.page.margins.bottom;
    const ensure = (h) => {
      if (doc.y + h > bottom()) doc.addPage();
    };

    /** A paragraph with **bold** parts and "Label:" leads drawn bold. */
    const para = (text, { size = 10.5, color = C.ink, font = 'sans', bold = 'sans-bold', gap = 7 } = {}) => {
      let t = text;
      const lead = /^([^:.!?\n*]{2,48}):\s+/.exec(t);
      const parts = [];
      if (lead) {
        parts.push([lead[0], true]);
        t = t.slice(lead[0].length);
      }
      t.split(/\*\*(.+?)\*\*/g).forEach((p, i) => p && parts.push([p, i % 2 === 1]));
      ensure(size * 3);
      doc.x = L;
      parts.forEach(([p, b], i) => {
        doc.font(b ? bold : font).fontSize(size).fillColor(b ? C.navy : color);
        const more = i < parts.length - 1;
        if (i === 0) doc.text(p, L, doc.y, { width: CW, lineGap: 3.4, continued: more });
        else doc.text(p, { continued: more });
      });
      doc.moveDown(gap / size);
    };
    const caption = (t) => {
      doc.font('sans-semi').fontSize(7.5).fillColor(C.bronze).text(t.toUpperCase(), L, doc.y, { width: CW, characterSpacing: 1.6 });
      doc.moveDown(0.4);
    };
    const lines = (n) => {
      for (let i = 0; i < n; i += 1) {
        ensure(24);
        const y = doc.y + 18;
        doc.save().moveTo(L, y).lineTo(L + CW, y).dash(2, { space: 3 }).lineWidth(0.6).strokeColor('#c9b48f').stroke().undash().restore();
        doc.y = y + 4;
      }
      doc.moveDown(0.6);
    };

    // ---- Contents ----
    doc.addPage();
    doc.font('serif-bold').fontSize(30).fillColor(C.navy).text(ui.toc, L, 90, { width: CW });
    doc.moveDown(1);
    // 28.12.2026 (Natalia): all six chapters are listed even when the file has only chapter 1.
    const whole = [1, 2, 3, 4, 5, 6].every((k) => chapters[k]);
    ui.chapters.forEach((t, i) => {
      const here = !!chapters[i + 1];
      const y0 = doc.y;
      doc.font('serif-bold').fontSize(18).fillColor(C.gold).fillOpacity(here ? 1 : 0.6).text(String(i + 1), L, y0, { width: 26 });
      doc.font(here && !whole ? 'serif-bold' : 'serif').fontSize(18).fillColor(C.navy).fillOpacity(here ? 1 : 0.6).text(t, L + 26, y0, { width: CW - 26 });
      if (!whole) doc.font('sans').fontSize(9).fillColor(here ? C.bronze : C.soft).fillOpacity(1).text(here ? ui.tocHere : ui.tocLater, L + 26, doc.y + 1, { width: CW - 26 });
      doc.fillOpacity(1);
      doc.y += 14;
    });

    // ---- Chapters ----
    for (let n = 1; n <= 6; n += 1) {
      const c = chapters[n];
      if (!c) continue;
      doc.addPage();
      doc.font('sans-semi').fontSize(8).fillColor(C.bronze).text(ui.ordinals[n - 1].toUpperCase(), L, 80, { width: CW, align: 'center', characterSpacing: 3 });
      doc.font('serif').fontSize(30).fillColor(C.navy).text(ui.chapters[n - 1], L, doc.y + 6, { width: CW, align: 'center', lineGap: -2 });
      doc.moveDown(0.6);
      if (c.epigraph) {
        doc.font('serif-italic').fontSize(15).fillColor(C.soft).text(c.epigraph, L + 20, doc.y, { width: CW - 40, align: 'center' });
        doc.moveDown(1);
      }
      paras(c.intro).forEach((p) => para(p));
      (c.sections || []).forEach((s, i) => {
        if (n === 6 && i === 0 && bodygraphPng) {
          ensure(300);
          try {
            doc.image(bodygraphPng, L + (CW - 230) / 2, doc.y, { width: 230 });
            doc.y += 8;
          } catch {}
          doc.moveDown(0.5);
        }
        // The observation diary is a page of its own in the book.
        if (/Дневник наблюдения|Щоденник спостереження|Observation diary/i.test(s.title)) {
          doc.addPage();
          doc.y = 80;
        } else ensure(70);
        doc.moveDown(0.4);
        doc.font('serif-bold').fontSize(19).fillColor(C.navy).text(s.title, L, doc.y, { width: CW });
        doc.moveDown(0.35);
        const ps = paras(s.text);
        if (/Дневник наблюдения|Щоденник спостереження|Observation diary/i.test(s.title) && ps.length) {
          para(ps[0].split('\n')[0]);
          ps.join('\n').split('\n').slice(1).map((q) => q.trim()).filter(Boolean).forEach((q, j) => {
            para(`${j + 1}. ${q.replace(/^\d+[.)]\s*/, '')}`, { gap: 2 });
            lines(2);
          });
        } else {
          ps.forEach((p) => para(p.replace(SITE_LINK, '').trim()));
        }
        if (i === 0 && c.quote) {
          ensure(50);
          const y0 = doc.y;
          doc.font('serif-italic').fontSize(16).fillColor('#5a3a1a').text(c.quote, L + 14, y0, { width: CW - 14 });
          doc.save().moveTo(L + 2, y0).lineTo(L + 2, doc.y).lineWidth(2.5).strokeColor(C.gold).stroke().restore();
          doc.moveDown(0.8);
        }
      });
      if (c.example) {
        doc.moveDown(0.4);
        caption(ui.example);
        para(c.example);
      }
      if (c.discovery) {
        doc.moveDown(0.6);
        const label = (n === 6 ? ui.discovery6 : ui.discovery).toUpperCase();
        const w = CW - 28;
        doc.font('serif-bold').fontSize(15);
        const h = doc.heightOfString(c.discovery, { width: w, lineGap: 1 }) + 40;
        ensure(h + 10);
        const y0 = doc.y;
        doc.save().roundedRect(L, y0, CW, h, 4).fill(C.sand).restore();
        doc.font('sans-semi').fontSize(7.5).fillColor(C.bronze).text(label, L + 14, y0 + 12, { width: w, characterSpacing: 1.6 });
        doc.font('serif-bold').fontSize(15).fillColor(C.navy).text(c.discovery, L + 14, y0 + 28, { width: w, lineGap: 1 });
        doc.y = y0 + h + 12;
      }
      if (c.question && n < 6) {
        doc.moveDown(0.4);
        caption(ui.questions);
        doc.font('serif').fontSize(15).fillColor(C.navy).text(c.question, L, doc.y, { width: CW, lineGap: 1 });
        doc.moveDown(0.4);
        if (answers[n]) para(answers[n], { font: 'sans', color: C.soft });
        else lines(4);
      }
      if (c.next) {
        doc.moveDown(0.4);
        doc.font('serif-italic').fontSize(14).fillColor(C.soft).text(c.next, L, doc.y, { width: CW });
        doc.moveDown(0.6);
      }
      if (n === 6 && c.element) {
        ensure(120);
        doc.moveDown(0.6);
        doc.font('serif-bold').fontSize(19).fillColor(C.navy).text(c.element.title, L, doc.y, { width: CW });
        doc.moveDown(0.35);
        paras(c.element.text).forEach((p) => para(p));
      }
    }

    // ---- The series and the way on ----
    if (chapters[6]) {
      doc.addPage();
      const ccx = W / 2;
      const ccy = 190;
      doc.save().circle(ccx, ccy, 92).dash(1.5, { space: 3 }).lineWidth(0.7).strokeColor(C.gold).stroke().undash().restore();
      const around = [['crystal-fire.png', 0, -92, 1], ['crystal-water.png', 92, 0, 0.35], ['crystal-earth.png', 0, 92, 0.35], ['crystal-air.png', -92, 0, 0.35]];
      around.forEach(([f, dx, dy, op]) => {
        doc.save().opacity(op);
        doc.image(img(f), ccx + dx - 22, ccy + dy - 22, { width: 44, height: 44 });
        doc.restore();
      });
      doc.image(img('crystal-truth.png'), ccx - 36, ccy - 36, { width: 72, height: 72 });
      doc.y = ccy + 130;
      doc.font('serif-bold').fontSize(20).fillColor(C.navy).text(ui.way1, L, doc.y, { width: CW, align: 'center' });
      doc.moveDown(0.8);
      ui.books.forEach(([f, t, d]) => {
        ensure(70);
        const y0 = doc.y;
        doc.image(img(f), L, y0, { width: 40, height: 40 });
        doc.font('sans-bold').fontSize(11).fillColor(C.navy).text(t, L + 54, y0, { width: CW - 54 });
        doc.font('sans').fontSize(10).fillColor(C.ink).text(d, L + 54, doc.y + 1, { width: CW - 54, lineGap: 2.5 });
        doc.y = Math.max(doc.y, y0 + 44) + 10;
      });
      ensure(90);
      const gy = doc.y;
      doc.save().roundedRect(L, gy, CW, 74, 8).fill(C.navy).restore();
      doc.image(img('crystal-truth.png'), L + 14, gy + 11, { width: 52, height: 52 });
      doc.font('sans-bold').fontSize(11.5).fillColor(C.coverText).text(ui.gift[0], L + 80, gy + 16, { width: CW - 96 });
      doc.font('sans').fontSize(10).fillColor('#fbf7f0').text(ui.gift[1], L + 80, doc.y + 2, { width: CW - 96, lineGap: 2 });
      doc.y = gy + 92;
      doc.font('serif-bold').fontSize(19).fillColor(C.navy).text(ui.way2[0], L, doc.y, { width: CW });
      doc.moveDown(0.3);
      doc.font('sans').fontSize(10.5).fillColor(C.ink).text(ui.way2[1], L, doc.y, { width: CW, lineGap: 3 });
      doc.font('sans-semi').fontSize(10.5).fillColor(C.bronze).text(ui.site, L, doc.y + 4, { width: CW, link: ui.site, underline: true });
    }

    // Page numbers (not on the cover).
    const range = doc.bufferedPageRange();
    for (let i = 1; i < range.count; i += 1) {
      doc.switchToPage(i);
      const keep = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc.font('sans').fontSize(8).fillColor(C.soft).text(String(i + 1), 0, doc.page.height - 36, { width: doc.page.width, align: 'center', lineBreak: false });
      doc.page.margins.bottom = keep;
    }
    doc.end();
  });
}

module.exports = { renderBookPdf, fileName };
