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

function normalizeOne(o) {
  if (!o || typeof o !== 'object') return null;
  const pid = first(o, ['product_id', 'id', 'pid', 'productId']);
  const name = first(o, ['name', 'product_name', 'product', 'title', 'productName']);
  const validity = first(o, ['validity', 'duration', 'days', 'period', 'plan']);
  const cost = Number(String(first(o, ['cost', 'price', 'rate', 'amount']) ?? '').replace(/[^0-9.]/g, ''));
  if (pid === undefined || !name) return null;
  return { pid: String(pid).trim(), name: String(name).trim(), duration: prettyValidity(validity), cost: Number.isFinite(cost) ? cost : 0 };
}

export function normalizeProductList(data) {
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
  if (!arr) return [];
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
        if (r.ok && list.length) return { products: list, source: `${method} ${path}` };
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

// Fallback: the text copied from the supplier dashboard table,
// e.g. "102  ANGRY MOD ROOT  1 Day  $0.30  >_ Copy cURL"
export function parseProductsText(text) {
  const out = [];
  const seen = new Set();
  const re = /^\s*(\d+)\s+(.+?)\s+(\d+\s*(?:hours?|hrs?|days?|weeks?|months?|years?)|lifetime|permanent)\s+\$?\s*([0-9]+(?:\.[0-9]+)?)/i;
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.replace(/\t+/g, '  ').match(re);
    if (!m) continue;
    const p = { pid: m[1], name: m[2].trim().replace(/\s+/g, ' '), duration: prettyValidity(m[3].replace(/\s+/g, ' ')), cost: Number(m[4]) };
    const k = `${p.pid}|${p.duration}`;
    if (!seen.has(k)) { seen.add(k); out.push(p); }
  }
  return out;
}
