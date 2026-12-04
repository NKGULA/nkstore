// Reads the products assigned to this reseller account (for the admin "Fetch all products" button).
// The buy docs only describe /generate_key.php, so the list endpoint is configurable and several common
// names are tried. If none answers, the admin panel offers a "paste the dashboard table" fallback.
import { XETTRYX_URL, xettryxHeaders } from './upstream.js';

const CANDIDATE_PATHS = ['products.php', 'get_products.php', 'list_products.php', 'my_products.php', 'assigned_products.php', 'products'];

const first = (o, keys) => { for (const k of keys) if (o?.[k] !== undefined && o[k] !== null && o[k] !== '') return o[k]; return undefined; };

export function prettyValidity(v) {
  if (v === undefined || v === null || v === '') return '';
  if (typeof v === 'number' || /^\d+$/.test(String(v).trim())) {
    const n = Number(v);
    return `${n} Day${n === 1 ? '' : 's'}`;
  }
  const s = String(v).trim();
  const m = s.match(/^(\d+)\s*([a-z]+)$/i);
  if (m) {
    const n = Number(m[1]);
    const u = m[2].toLowerCase().replace(/s$/, '');
    const word = { d: 'Day', day: 'Day', h: 'Hour', hr: 'Hour', hour: 'Hour', w: 'Week', week: 'Week', m: 'Month', month: 'Month', y: 'Year', year: 'Year' }[u];
    if (word) return `${n} ${word}${n === 1 ? '' : 's'}`;
  }
  return s;
}

const UNIT = '(?:hours?|hrs?|h|days?|d|weeks?|w|months?|years?|y|lifetime|permanent)';
const DUR_RE = new RegExp(`(\\d+\\s*${UNIT}|lifetime|permanent)\\s*$`, 'i');
const DUR_FULL_RE = new RegExp(`^\\s*(\\d+\\s*${UNIT}|lifetime|permanent)\\s*$`, 'i');
// trailing "(1 Hour)", "[3 hours]", "- 6hrs", ": 1 day"
const DUR_TAIL_RE = new RegExp(`[\\s\\-–:|(\\[]*(\\d+\\s*${UNIT}|lifetime|permanent)[)\\]]*\\s*$`, 'i');

// "legendwire 1 hours" -> { name: "legendwire", duration: "1 Hour" }. A validity that is already given wins.
export function splitNameDuration(rawName, rawDuration = '') {
  let name = String(rawName ?? '').trim().replace(/\s+/g, ' ');
  let duration = prettyValidity(rawDuration);
  for (let i = 0; i < 2; i++) {
    const m = name.match(DUR_TAIL_RE);
    if (!m || m.index === 0) break;
    const found = prettyValidity(m[1].replace(/\s+/g, ' '));
    if (!duration) duration = found;
    else if (found !== duration) break;
    name = name.slice(0, m.index).replace(/[\s\-–:|(\[]+$/, '').trim();
  }
  return { name, duration };
}

// Looks for the validity anywhere in the supplier's item: well-known keys first, then any key that
// looks like one (validity_days, duration_hours ...), then any value that is just "3 Hours" / "7 days".
const VALIDITY_KEYS = ['validity', 'duration', 'days', 'period', 'plan', 'validity_days', 'duration_days', 'valid_days', 'validity_hours',
  'duration_hours', 'hours', 'time', 'term', 'expiry', 'expires', 'expire_in', 'type', 'variant', 'package', 'label'];
function findValidity(o) {
  for (const k of VALIDITY_KEYS) {
    const v = o?.[k];
    if (v === undefined || v === null || v === '') continue;
    if (typeof v === 'number' || /^\d+$/.test(String(v).trim())) {
      const n = Number(v);
      if (/hour|hr/i.test(k)) return `${n} Hour${n === 1 ? '' : 's'}`;
      if (/min/i.test(k)) return `${n} Minute${n === 1 ? '' : 's'}`;
      if (n > 0 && /day|valid|duration|period|expir|^days$|^hours$/i.test(k)) return prettyValidity(n);
      continue;
    }
    const sp = splitNameDuration(String(v));
    if (DUR_FULL_RE.test(String(v))) return prettyValidity(String(v).trim());
    if (/^(validity|duration|period|plan|time|term)$/i.test(k)) return String(v).trim();
    if (sp.duration) return sp.duration;
  }
  for (const [k, v] of Object.entries(o || {})) {
    if (typeof v === 'string' && DUR_FULL_RE.test(v) && !/name|title/i.test(k)) return prettyValidity(v.trim());
    if (/(^|_)(validity|duration|period)(_|$)/i.test(k) && (typeof v === 'string' || typeof v === 'number') && String(v).trim()) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) return /hour|hr/i.test(k) ? `${n} Hour${n === 1 ? '' : 's'}` : prettyValidity(n);
      return String(v).trim();
    }
  }
  return '';
}

function normalizeOne(o) {
  if (!o || typeof o !== 'object') return null;
  const pid = first(o, ['product_id', 'id', 'pid', 'productId']);
  const name = first(o, ['name', 'product_name', 'product', 'title', 'productName', 'product_title']);
  const validity = findValidity(o);
  const cost = Number(String(first(o, ['cost', 'price', 'rate', 'amount']) ?? '').replace(/[^0-9.]/g, ''));
  if (pid === undefined || !name) return null;
  const sp = splitNameDuration(name, validity);
  return { pid: String(pid).trim(), name: sp.name, duration: sp.duration, cost: Number.isFinite(cost) ? cost : 0 };
}

export function rawList(data) {
  let arr = null;
  if (Array.isArray(data)) arr = data;
  else if (data && typeof data === 'object') {
    for (const k of ['products', 'data', 'items', 'result', 'assigned_products', 'list']) {
      const v = data[k];
      if (Array.isArray(v)) { arr = v; break; }
      if (v && typeof v === 'object') {
        if (Array.isArray(v.products)) { arr = v.products; break; }
        const vals = Object.values(v);
        if (vals.length && vals.every((x) => x && typeof x === 'object')) { arr = vals.map((x, i) => ({ id: Object.keys(v)[i], ...x })); break; }
      }
    }
  }
  return arr || [];
}

export function normalizeProductList(data) {
  const arr = rawList(data);
  const seen = new Set();
  return arr.map(normalizeOne).filter((p) => {
    if (!p) return false;
    const k = `${p.pid}|${p.duration}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export async function fetchApiProducts() {
  const headers = xettryxHeaders();
  const base = XETTRYX_URL();
  const paths = process.env.XETTRYX_PRODUCTS_PATH ? [process.env.XETTRYX_PRODUCTS_PATH.replace(/^\/+/, '')] : CANDIDATE_PATHS;
  const tried = [];
  for (const path of paths) {
    for (const method of ['GET', 'POST']) {
      try {
        const r = await fetch(`${base}/${path}`, {
          method, headers: method === 'POST' ? { ...headers, 'Content-Type': 'application/json' } : headers,
          body: method === 'POST' ? '{}' : undefined, signal: AbortSignal.timeout(15000),
        });
        const text = await r.text();
        let data = null;
        try { data = JSON.parse(text); } catch { /* not JSON */ }
        if (r.status === 401 || r.status === 403) throw new Error('The supplier rejected the API token (check XETTRYX_API_TOKEN).');
        const list = data ? normalizeProductList(data) : [];
        tried.push(`${method} ${path} -> HTTP ${r.status}${list.length ? ` (${list.length} products)` : ''}`);
        if (r.ok && list.length) return { products: list, source: `${method} ${path}`, sample: rawList(data)[0] || null };
      } catch (e) {
        if (/token/i.test(e.message)) throw e;
        tried.push(`${method} ${path} -> ${e.message}`);
      }
    }
  }
  const err = new Error('Could not find the product-list endpoint on the supplier API. Use "Paste from dashboard" below, or set XETTRYX_PRODUCTS_PATH.');
  err.tried = tried;
  throw err;
}

// Fallback: text copied from the supplier dashboard / your own list. One product per line, e.g.
//   "102  ANGRY MOD ROOT  1 Day  $0.30  >_ Copy cURL"      (validity in its own column)
//   "1 legendwire 1 hours"                                    (validity inside the name, no cost)
//   "id = 2 legendwire 3 hours"
export function parseProductsText(text) {
  const out = [];
  const seen = new Set();
  for (let line of String(text || '').split(/\r?\n/)) {
    line = line.replace(/>_?\s*copy\s*curl/i, '').replace(/\t+/g, '  ').trim();
    const m = line.match(/^(?:id\s*[=:]\s*)?(\d+)\s*[-–,:|]?\s+(.+)$/i);
    if (!m) continue;
    let rest = m[2].trim();
    let cost = 0;
    const c = rest.match(/\s+\$?\s*([0-9]+(?:\.[0-9]+)?)\s*\$?$/);
    if (c && /\$/.test(rest.slice(c.index)) || (c && DUR_RE.test(rest.slice(0, c.index)))) { cost = Number(c[1]); rest = rest.slice(0, c.index).trim(); }
    const sp = splitNameDuration(rest);
    if (!sp.name) continue;   // a missing validity is allowed here: it can be typed in the admin panel
    const p = { pid: m[1], name: sp.name, duration: sp.duration, cost };
    const k = `${p.pid}|${p.duration}`;
    if (!seen.has(k)) { seen.add(k); out.push(p); }
  }
  return out;
}
