// Run on the server:  node scripts/test-upstream.js
// Harmless check: lists the products assigned to your supplier account. It never buys a key.
import { fetchApiProducts } from '../src/xettryxProducts.js';
import { XETTRYX_URL } from '../src/upstream.js';

console.log('Endpoint:', XETTRYX_URL(), '| token set:', !!process.env.XETTRYX_API_TOKEN);
try {
  const { products, source } = await fetchApiProducts();
  console.log(`OK via ${source}: ${products.length} products`);
  for (const p of products) console.log(` ${p.pid}\t${p.name}\t${p.duration}\t$${p.cost}`);
} catch (e) {
  console.log('FAILED:', e.message);
  (e.tried || []).forEach((t) => console.log('  tried', t));
}
