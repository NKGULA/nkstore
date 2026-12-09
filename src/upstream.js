// Supplier: Xettryx Auth reseller API (https://xettryxauth.alwaysdata.net/api/v1)
// Auth: header  X-API-Token: <token>     Buy: POST /generate_key.php  { product_id, quantity }
// Config (environment variables, never hard-code the token):
//   XETTRYX_API_TOKEN  (required)  secret API token
//   XETTRYX_API_URL    (optional)  default https://xettryxauth.alwaysdata.net/api/v1

export const XETTRYX_URL = () => String(process.env.XETTRYX_API_URL || 'https://xettryxauth.alwaysdata.net/api/v1').replace(/\/+$/, '');

export function xettryxHeaders(extra = {}) {
  const token = process.env.XETTRYX_API_TOKEN;
  if (!token) throw new Error('XETTRYX_API_TOKEN missing');
  return { 'X-API-Token': token, Accept: 'application/json', ...extra };
}

const clean = (v, n = 150) => String(v ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

// Pulls the key out of the different shapes the API may answer with.
function extractKey(data) {
  const d = data?.data && typeof data.data === 'object' ? data.data : data;
  let k = d?.license_key ?? d?.key ?? data?.license_key ?? data?.key ?? d?.keys ?? d?.license_keys ?? d?.result?.license_key ?? null;
  if (Array.isArray(k)) k = k.length === 1 ? k[0] : k.join('\n');
  if (k && typeof k === 'object') k = k.license_key ?? k.key ?? null;
  return k ? String(k).trim() : null;
}

// Same signature as before so routes/purchase.js and routes/reseller-api.js keep working.
// product.apiProductId = the supplier's product id (e.g. 102); older products without it fall back to product.pid.
// The validity is fixed by that id, so no duration is sent.
export async function fetchRealKey(sku, product, androidId = null) {
  const productId = String(product?.apiProductId ?? product?.pid ?? '').trim();
  if (!productId) throw new Error('Product id (pid) missing for this product');
  const url = `${XETTRYX_URL()}/generate_key.php`;
  const headers = xettryxHeaders({ 'Content-Type': 'application/json' });
  const pidNum = /^\d+$/.test(productId) ? Number(productId) : productId;

  console.log(`[Xettryx] Request: POST ${url} product_id=${productId} quantity=1`);

  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ product_id: pidNum, quantity: 1 }),
      signal: AbortSignal.timeout(20000),
      redirect: 'follow',
    });
  } catch (err) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') throw new Error('Request timed out. Please try again.');
    throw new Error(`Connection failed: ${err.message}`);
  }

  const text = await response.text();
  console.log('[Xettryx] HTTP', response.status, 'raw response (first 300 chars):', text.slice(0, 300).replace(/license_key"?\s*:\s*"[^"]*"/i, 'license_key":"***"'));
  const looksHtml = /^\s*(<!doctype|<html|<head|<body|<center|<\?xml)/i.test(text);

  if (response.status === 404 || response.status === 410) {
    console.error(`[Xettryx] ENDPOINT NOT FOUND (HTTP ${response.status}) at ${url} - check XETTRYX_API_URL`);
    throw new Error('Supplier server is temporarily unavailable (endpoint not found). Please try again later.');
  }
  if (response.status >= 500) throw new Error(`Supplier server is temporarily unavailable (HTTP ${response.status}). Please try again later.`);
  if (response.status === 429) throw new Error('Supplier is busy (too many requests). Please try again in a minute.');

  let data;
  try {
    data = JSON.parse(text);
  } catch (_) {
    if (response.ok && !looksHtml && text.trim() && text.trim().length < 100 && !/[<>]/.test(text)) return text.trim();
    console.error('[Xettryx] Unreadable supplier response, HTTP', response.status, text.slice(0, 200));
    throw new Error(looksHtml || !response.ok
      ? 'Supplier server returned an unexpected page. Please try again later.'
      : 'Supplier returned an unreadable response. Please try again later.');
  }

  if (!response.ok) {
    const msg = clean(data?.message || data?.error || `HTTP ${response.status}`);
    if (response.status === 401 || response.status === 403) console.error('[Xettryx] auth rejected - check XETTRYX_API_TOKEN:', msg);
    throw new Error(`API error: ${msg}`);
  }
  if (data.success === false || data.status === false || data.status === 'error') {
    throw new Error(clean(data.message || data.error || 'API reported failure'));
  }

  const key = extractKey(data);
  if (!key) {
    console.error('[Xettryx] No key in response:', JSON.stringify(data).slice(0, 300));
    throw new Error('maintenance .or. out of stock');
  }
  console.log('[Xettryx] Key fetched successfully');
  return key;
}
