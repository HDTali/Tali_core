// Natalia's knowledge base for website Tali (08.12.2026).
// content/tali/knowledge.ru.json is a one-time copy of the Telegram bot library
// (Airtable knowledge_base, 186 texts). The site no longer reads Airtable.
//
// pickForChart() finds every text that belongs to this chart, in reading order:
// type, authority, profile and its two lines, channels, open centers, defined
// centers, environment, motivation, perspective, definition, cross.
// The bot sent at most 6 texts per answer; here Tali gets all that apply.

const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'content', 'tali', 'knowledge.ru.json');
let cached = null;

function items() {
  const mtime = fs.statSync(FILE).mtimeMs;
  if (!cached || cached.mtime !== mtime) {
    cached = { mtime, items: JSON.parse(fs.readFileSync(FILE, 'utf8')).items };
  }
  return cached.items;
}

const low = (v) => String(v || '').toLowerCase().trim();

const TYPE = {
  generator: 'type_generator',
  'manifesting generator': 'type_mg',
  manifestor: 'type_manifestor',
  projector: 'type_projector',
  reflector: 'type_reflector',
};

function authorityKey(a) {
  const s = low(a);
  if (s.startsWith('emotional') || s.includes('solar')) return 'authority_emotional';
  if (s.startsWith('sacral')) return 'authority_sacral';
  if (s.startsWith('splenic')) return 'authority_splenic';
  if (s.startsWith('ego') || s.includes('heart')) return 'authority_ego';
  if (s.startsWith('self')) return 'authority_self_projected';
  if (s.startsWith('lunar')) return 'authority_lunar';
  if (s.startsWith('mental') || s.includes('none') || s.includes('no inner')) return 'authority_mental';
  return null;
}

const CENTER = {
  head: ['head', 'head'],
  ajna: ['ajna', 'ajna'],
  throat: ['throat_defined', 'throat'],
  g: ['g_defined', 'g_center'],
  gcenter: ['g_defined', 'g_center'],
  ego: ['ego', 'ego'],
  heart: ['ego', 'ego'],
  solarplexus: ['emotional_defined', 'emotional'],
  emotional: ['emotional_defined', 'emotional'],
  sacral: ['sacral', 'sacral'],
  spleen: ['spleen', 'spleen'],
  root: ['root', 'root'],
};
const centerId = (c) => CENTER[low(c).replace(/[\s_-]/g, '')];

const ENV = ['caves', 'markets', 'kitchens', 'mountains', 'valleys', 'shores'];
const DEFINITION = { single: 'definition_single', split: 'definition_split', 'triple split': 'definition_triple', 'quadruple split': 'definition_quadruple' };
const VIEW = { wanting: 'want', want: 'want' };
const CROSS_ALIAS = { vessel_of_love: 'vessel_love' };

function crossKey(cross) {
  const m = /Cross of (?:the )?([A-Za-z\s]+?)(?:\s*[(|]|$)/i.exec(String(cross || ''));
  if (!m) return null;
  const id = low(m[1]).replace(/\s+/g, '_');
  return `cross_${CROSS_ALIAS[id] || id}`;
}

// Returns [{ key, section, topic, content }] for this chart, without duplicates.
function pickForChart(thdData) {
  const d = thdData || {};
  const c = d.chart || {};
  const centers = d.centers || {};
  const phs = d.phs || {};
  const rp = d.ravePsychology || {};
  const keys = [];

  const typeKey = TYPE[low(c.type)];
  keys.push(typeKey);
  keys.push(authorityKey(c.authority));
  if (typeKey === 'type_generator' || typeKey === 'type_mg') keys.push('sacral_response_mechanics');

  const prof = /(\d)\s*\/\s*(\d)/.exec(String(c.profile || ''));
  if (prof) keys.push(`profile_${prof[1]}_${prof[2]}`, `line_${prof[1]}`, `line_${prof[2]}`);

  for (const ch of d.channels || []) {
    const m = /(\d+)\s*-\s*(\d+)/.exec(String((ch && (ch.id || ch.gates)) || ch || ''));
    if (m) keys.push(`channel_${m[1]}_${m[2]}`, `channel_${m[2]}_${m[1]}`);
  }
  for (const x of centers.open || []) {
    const id = centerId(x);
    if (id) keys.push(`center_open_${id[1]}`);
  }
  for (const x of centers.defined || []) {
    const id = centerId(x);
    if (id) keys.push(`center_defined_${id[0]}`);
  }

  const env = ENV.find((e) => low(phs.environment).includes(e));
  if (env) keys.push(`env_${env}_${low(phs.environmentOrientation) === 'right' ? 'right' : 'left'}`);
  if (rp.motivation) keys.push(`motivation_${low(rp.motivation)}`);
  if (rp.perspective) keys.push(`view_${VIEW[low(rp.perspective)] || low(rp.perspective)}`);
  keys.push(DEFINITION[low(c.definition)]);
  keys.push(crossKey(c.incarnationCross));

  const all = items();
  const seen = new Set();
  const out = [];
  for (const k of keys) {
    if (!k || seen.has(k) || !all[k]) continue;
    seen.add(k);
    out.push({ key: k, ...all[k] });
  }

  // The bot library has 37 crosses; the site's cross texts (hd_terms, 117 crosses,
  // written for the website reading) fill in the rest.
  const ck = crossKey(c.incarnationCross);
  if (ck && !all[ck]) {
    const site = siteCross(ck.replace(/^cross_/, ''));
    if (site) out.push({ key: ck, section: 'Крест', topic: site.name, content: site.text });
  }
  return out;
}

let siteCrosses = null;
function siteCross(id) {
  if (!siteCrosses) siteCrosses = require('../content/hd_terms.ru.json').crosses || {};
  const alias = { vessel_love: 'vessel_of_love' };
  return siteCrosses[id] || siteCrosses[alias[id]] || null;
}

// Text for the <knowledge> block of the prompt.
function knowledgeText(picked) {
  return picked.map((p) => `[${p.section} · ${p.topic}]\n${p.content}`).join('\n\n');
}

module.exports = { pickForChart, knowledgeText, crossKey, authorityKey };
