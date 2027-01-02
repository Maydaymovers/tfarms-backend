export const AGRI_ADMIN_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>TFarms AgriInfrastructure admin</title>
<style>
body{font:15px system-ui,sans-serif;margin:24px auto;max-width:980px;padding:0 16px;color:#111}
h1{font-size:20px} h2{font-size:16px;margin-top:28px}
input,select,button{font:inherit;padding:6px 10px} button{cursor:pointer}
.scroll{overflow-x:auto} table{border-collapse:collapse;width:100%} th,td{text-align:left;vertical-align:top;padding:6px 8px;border-bottom:1px solid #ddd;font-size:14px}
.warn{color:#b00020} .ok{color:#0a7a2f} .muted{color:#666}
</style></head><body>
<h1>AgriInfrastructure: container rentals</h1>
<p>API key: <input id="key" type="password" size="30" autocomplete="off"> <button id="load">Load</button>
<span class="muted">Kept in this tab only.</span></p>
<div id="msg" class="muted" role="status"></div>

<h2>Rental requests</h2>
<div class="scroll"><table id="requests"><thead><tr><th>Received</th><th>Customer</th><th>Container</th><th>Needs</th><th>Supplier</th><th>Status</th></tr></thead><tbody></tbody></table></div>

<h2>Suppliers</h2>
<div class="scroll"><table id="suppliers"><thead><tr><th>Business</th><th>Contact</th><th>Location</th><th>Status</th></tr></thead><tbody></tbody></table></div>

<h2>Container listings</h2>
<p><input id="ln" placeholder="Name" size="22"> <input id="lt" placeholder="Type, e.g. Refrigerated" size="22"> <input id="lw" placeholder="Wix item ID" size="22"> <button id="add">Add listing</button></p>
<div class="scroll"><table id="listings"><thead><tr><th>Name</th><th>Type</th><th>Wix item ID</th><th>Availability</th></tr></thead><tbody></tbody></table></div>

<script>
const $ = (id) => document.getElementById(id);
const keyEl = $('key');
keyEl.value = sessionStorage.getItem('k') || '';
function say(t, cls) { const m = $('msg'); m.textContent = t; m.className = cls || 'muted'; }
async function api(method, path, body) {
  const res = await fetch('/api/agri/admin/' + path, { method, headers: { 'x-api-key': keyEl.value, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data && data.message) ? [].concat(data.message).join(', ') : 'HTTP ' + res.status);
  return data;
}
// Everything from the public form is set with textContent, never as HTML.
function row(tbody, cells) {
  const tr = document.createElement('tr');
  for (const c of cells) { const td = document.createElement('td'); td.style.whiteSpace = 'pre-line'; if (c instanceof Node) td.appendChild(c); else td.textContent = c == null ? '' : String(c); tr.appendChild(td); }
  tbody.appendChild(tr);
}
function picker(options, value, onChange) {
  const s = document.createElement('select');
  for (const [v, label] of options) { const o = document.createElement('option'); o.value = v; o.textContent = label; s.appendChild(o); }
  s.value = value;
  s.onchange = () => act(() => onChange(s.value));
  return s;
}
const same = (list) => list.map((v) => [v, v]);
const join = (parts) => parts.filter(Boolean).join('\\n');
async function act(fn) {
  try { await fn(); await load(); say('Saved.', 'ok'); }
  catch (e) { await load(); say(e.message, 'warn'); }
}
async function load() {
  sessionStorage.setItem('k', keyEl.value);
  try {
    const [requests, suppliers, listings] = await Promise.all([api('GET', 'rental-requests'), api('GET', 'suppliers'), api('GET', 'containers')]);
    const body = (id) => { const b = $(id).querySelector('tbody'); b.replaceChildren(); return b; };
    const verified = suppliers.filter((s) => s.status === 'VERIFIED').map((s) => [s.id, s.businessName]);
    const rb = body('requests');
    for (const r of requests) {
      const options = [['', 'Not assigned'], ...verified];
      if (r.supplierId && !verified.some(([id]) => id === r.supplierId)) options.push([r.supplierId, r.supplier.businessName + ' (not verified)']);
      row(rb, [
        new Date(r.createdAt).toLocaleString(),
        join([r.customerName, r.email, r.phone]),
        r.listing ? r.listing.name : (r.wixItemId ? 'Unmatched Wix item ' + r.wixItemId : 'Not chosen'),
        join([r.quantity + ' x, ' + r.location, r.startDate && 'From ' + r.startDate.slice(0, 10), r.durationMonths && r.durationMonths + ' months', r.message, ...r.quotes.map((q) => 'Quote $' + q.monthlyRate + '/mo (' + q.status + '): TFarms $' + q.tfarmsMonthly + ', supplier $' + q.supplierMonthly)]),
        picker(options, r.supplierId || '', (v) => v ? api('PATCH', 'rental-requests/' + r.id, { supplierId: v }) : Promise.resolve()),
        picker(same(['NEW', 'REVIEWING', 'QUOTED', 'APPROVED', 'CLOSED']), r.status, (v) => api('PATCH', 'rental-requests/' + r.id, { status: v })),
      ]);
    }
    const sb = body('suppliers');
    for (const s of suppliers) {
      row(sb, [join([s.businessName, s.details]), join([s.contactName, s.email, s.phone]), s.location,
        picker(same(['PENDING', 'VERIFIED', 'REJECTED', 'SUSPENDED']), s.status, (v) => api('PATCH', 'suppliers/' + s.id, { status: v }))]);
    }
    const lb = body('listings');
    for (const l of listings) {
      row(lb, [l.name, l.containerType, l.wixItemId,
        picker(same(['AVAILABLE', 'LIMITED', 'UNAVAILABLE']), l.availability, (v) => api('PATCH', 'containers/' + l.id, { availability: v }))]);
    }
    say(requests.length + ' requests, ' + suppliers.length + ' suppliers, ' + listings.length + ' listings.', 'ok');
  } catch (e) { say(e.message, 'warn'); }
}
$('load').onclick = load;
$('add').onclick = () => act(async () => {
  await api('POST', 'containers', { name: $('ln').value, containerType: $('lt').value, wixItemId: $('lw').value });
  $('ln').value = $('lt').value = $('lw').value = '';
});
if (keyEl.value) load();
</script>
</body></html>`;
