export const ADMIN_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>TFarms admin</title>
<style>
body{font:15px system-ui,sans-serif;margin:24px auto;max-width:980px;padding:0 16px;color:#111}
h1{font-size:20px} h2{font-size:16px;margin-top:28px}
input,button{font:inherit;padding:6px 10px} button{cursor:pointer}
table{border-collapse:collapse;width:100%} th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #ddd;font-size:14px}
.warn{color:#b00020} .ok{color:#0a7a2f} .muted{color:#666}
</style></head><body>
<h1>TFarms orders and payouts</h1>
<p>API key: <input id="key" type="password" size="36" autocomplete="off"> <button id="save">Load</button>
<span class="muted">Kept in this tab only.</span></p>
<div id="msg" class="muted"></div>
<p class="muted">1. Create an order. 2. Send the hotel its payment link. 3. When the work is done, press Complete. 4. Press Send under Pending payouts.</p>

<h2>QuickBooks</h2>
<p><button id="qbconnect">Connect QuickBooks</button> <button id="qbtest">Test Connection</button></p>
<div id="qbstatus" class="muted" role="status">Enter the API key and press Load.</div>
<div id="qbresult" role="status"></div>
<div id="qbinfo" class="muted"></div>

<h2>New order</h2>
<p><select id="ov"></select> <input id="oa" placeholder="Amount in USD" size="14"> <input id="on" placeholder="Note (optional)" size="24"> <button id="order">Create payment link</button></p>
<p id="linkbox" hidden>Payment link for the hotel: <input id="link" readonly size="60"> <button id="copy">Copy</button></p>

<h2>Orders</h2>
<table id="orders"><thead><tr><th>Created</th><th>Hotel</th><th>Vendor</th><th>Amount</th><th>Note</th><th>Status</th><th></th></tr></thead><tbody></tbody></table>

<h2>Vendors</h2>
<table id="vendors"><thead><tr><th>Name</th><th>Hotel</th><th>Status</th><th>PayPal email</th><th>Venmo</th><th>QuickBooks ID</th><th></th></tr></thead><tbody></tbody></table>

<h2>Payout without an order</h2>
<p><select id="nv"></select> <input id="na" placeholder="Amount, e.g. 1.00" size="14"> <select id="nr"><option value="PAYPAL">PayPal</option><option value="VENMO">Venmo</option></select> <button id="create">Create payout</button>
<span class="muted">Creates it as PENDING. Do not use this for an order above: that would pay the vendor twice.</span></p>

<h2>Pending payouts</h2>
<table id="pending"><thead><tr><th>Vendor</th><th>Send to</th><th>QuickBooks ID</th><th>Amount</th><th>Fee</th><th>Vendor receives</th><th></th></tr></thead><tbody></tbody></table>

<h2>All payouts</h2>
<p><button id="reconcile">Check PayPal status of PROCESSING payouts</button></p>
<table id="all"><thead><tr><th>Created</th><th>Vendor</th><th>Amount</th><th>Rail</th><th>Status</th><th>PayPal batch</th><th>Failure reason</th></tr></thead><tbody></tbody></table>

<script>
const $ = (id) => document.getElementById(id);
const keyEl = $('key');
keyEl.value = sessionStorage.getItem('k') || '';
function say(t, cls) { const m = $('msg'); m.textContent = t; m.className = cls || 'muted'; }
async function api(method, path, body) {
  const res = await fetch(path, { method, headers: { 'x-api-key': keyEl.value, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  if (!res.ok) throw new Error((data && data.message) ? [].concat(data.message).join(', ') : 'HTTP ' + res.status);
  return data;
}
function cell(tr, text) { const td = document.createElement('td'); td.textContent = text == null ? '' : String(text); tr.appendChild(td); return td; }
function clear(id) { $(id).querySelector('tbody').replaceChildren(); return $(id).querySelector('tbody'); }

async function load(keep) {
  sessionStorage.setItem('k', keyEl.value);
  if (!keep) say('Loading...');
  try {
    const [payouts, vendors, orders, hotels] = await Promise.all([api('GET', '/payouts'), api('GET', '/vendors'), api('GET', '/orders'), api('GET', '/hotels')]);
    const hmap = {}; for (const h of hotels) hmap[h.id] = h.name;
    const vmap = {}; for (const v of vendors) vmap[v.id] = v;
    const pb = clear('pending'), ab = clear('all');
    const vb = clear('vendors'), sel = $('nv'); sel.replaceChildren();
    const osel = $('ov'), chosen = osel.value; osel.replaceChildren();
    for (const v of vendors) {
      if (!v.name) continue;
      const tr = document.createElement('tr');
      cell(tr, v.name); cell(tr, v.hotelId ? hmap[v.hotelId] : 'MISSING'); cell(tr, v.status); cell(tr, v.hasPaypalEmail ? 'set' : 'MISSING'); cell(tr, v.hasVenmoHandle ? 'set' : 'MISSING'); cell(tr, v.hasQboVendorId ? 'set' : 'MISSING');
      const td = document.createElement('td');
      const be = document.createElement('button'); be.textContent = 'Set PayPal email'; be.onclick = () => setField(v, 'paypal-email', 'paypalEmail', 'PayPal email for ' + v.name);
      const bv = document.createElement('button'); bv.textContent = 'Set Venmo handle'; bv.onclick = () => setField(v, 'venmo-handle', 'venmoHandle', 'Venmo handle for ' + v.name);
      const bq = document.createElement('button'); bq.textContent = 'Set QuickBooks ID'; bq.onclick = () => setField(v, 'qbo-vendor-id', 'qboVendorId', 'QuickBooks vendor ID for ' + v.name);
      td.append(be, ' ', bv, ' ', bq);
      if (!v.hotelId) {
        const bh = document.createElement('button'); bh.textContent = 'Set hotel'; bh.onclick = () => setHotel(v);
        td.append(' ', bh);
      }
      const nx = NEXT_STATUS[v.status];
      if (nx) {
        const bs = document.createElement('button'); bs.textContent = nx.label;
        bs.title = v.status + ' -> ' + nx.to + '. Vendors move one step at a time.';
        bs.onclick = () => setStatus(v, nx.to);
        td.append(' ', bs);
      }
      tr.appendChild(td); vb.appendChild(tr);
      if (v.status === 'ACTIVE' && v.hasPaypalEmail && v.hotelId) {
        const oo = document.createElement('option'); oo.value = v.id; oo.textContent = v.name + ' (' + hmap[v.hotelId] + ')'; osel.appendChild(oo);
      }
      const o = document.createElement('option'); o.value = v.id; o.textContent = v.name; sel.appendChild(o);
    }
    if (chosen) osel.value = chosen;
    if (!osel.options.length) { const oo = document.createElement('option'); oo.value = ''; oo.textContent = 'No vendor is ready: needs hotel, ACTIVE, PayPal email'; osel.appendChild(oo); }
    const ob = clear('orders');
    for (const o of orders) {
      const tr = document.createElement('tr');
      const name = (vmap[o.vendorId] || {}).name || o.vendorId;
      cell(tr, new Date(o.createdAt).toLocaleString()); cell(tr, hmap[o.hotelId]); cell(tr, name);
      cell(tr, o.currency + ' ' + Number(o.amount).toFixed(2)); cell(tr, o.note); cell(tr, o.status);
      const td = document.createElement('td');
      const button = (label, fn) => { const b = document.createElement('button'); b.textContent = label; b.onclick = fn; td.append(b, ' '); };
      if (o.status === 'PENDING_PAYMENT') {
        const url = sessionStorage.getItem('link:' + o.id);
        if (url) button('Show link', () => showLink(url));
        button('Check payment', () => checkPayment(o));
      }
      if (o.status === 'PAID' || (o.status === 'COMPLETED' && !o.payoutId)) button('Complete', () => complete(o, name));
      tr.appendChild(td); ob.appendChild(tr);
    }
    for (const p of payouts) {
      const v = vmap[p.vendorId] || {};
      const name = v.name || p.vendorId;
      const ar = document.createElement('tr');
      cell(ar, new Date(p.createdAt).toLocaleString()); cell(ar, name); cell(ar, p.currency + ' ' + Number(p.amount).toFixed(2));
      cell(ar, p.rail); cell(ar, p.status); cell(ar, p.externalTransactionId || ''); cell(ar, p.failureReason || '');
      if (p.status === 'PROCESSING' && viaPaypal(p) && !p.externalTransactionId) {
        const td = document.createElement('td'); const rb = document.createElement('button'); rb.textContent = 'Retry send';
        rb.title = 'PayPal gave no answer last time. Safe to retry: PayPal ignores a duplicate.';
        rb.onclick = () => send(p, v, name); td.appendChild(rb); ar.appendChild(td);
      }
      ab.appendChild(ar);
      if (p.status === 'PENDING' && viaPaypal(p)) {
        const tr = document.createElement('tr');
        const has = p.rail === 'VENMO' ? v.hasVenmoHandle : v.hasPaypalEmail;
        cell(tr, name); cell(tr, (p.rail === 'VENMO' ? 'Venmo ' : 'PayPal ') + (has ? 'set' : 'MISSING')); cell(tr, v.hasQboVendorId ? 'set' : 'MISSING');
        cell(tr, p.currency + ' ' + Number(p.amount).toFixed(2));
        cell(tr, Number(p.feeAmount).toFixed(2)); cell(tr, net(p));
        const td = document.createElement('td'); const b = document.createElement('button'); b.textContent = 'Send';
        const ready = v.status === 'ACTIVE' && has;
        b.disabled = !ready; if (!ready) b.title = 'Vendor must be ACTIVE with a ' + (p.rail === 'VENMO' ? 'Venmo handle' : 'PayPal email');
        b.onclick = () => send(p, v, name);
        td.appendChild(b); tr.appendChild(td); pb.appendChild(tr);
      }
    }
    if (!keep) say(pb.children.length + ' pending, ' + payouts.length + ' total.', 'ok');
  } catch (e) { say(e.message, 'warn'); }
}
const NEXT_STATUS = {
  PENDING: { to: 'SETUP_REQUIRED', label: 'Move to SETUP_REQUIRED' },
  SETUP_REQUIRED: { to: 'BANK_CONNECTED', label: 'Move to BANK_CONNECTED' },
  BANK_CONNECTED: { to: 'VERIFICATION_PENDING', label: 'Move to VERIFICATION_PENDING' },
  VERIFICATION_PENDING: { to: 'ACTIVE', label: 'Activate' },
  ACTIVE: { to: 'SUSPENDED', label: 'Suspend' },
  SUSPENDED: { to: 'ACTIVE', label: 'Reactivate' },
};
async function setStatus(v, to) {
  if (!confirm('Change ' + v.name + ' from ' + v.status + ' to ' + to + '?')) return;
  say('Saving...');
  try { await api('PATCH', '/vendors/' + v.id + '/status', { status: to, reason: 'Changed from the admin page' }); say(v.name + ' is now ' + to + '.', 'ok'); }
  catch (e) { say(e.message, 'warn'); }
  load(true);
}
async function setField(v, path, field, label) {
  const val = prompt(label);
  if (!val) return;
  say('Saving...');
  try { await api('PUT', '/vendors/' + v.id + '/' + path, { [field]: val.trim() }); say('Saved.', 'ok'); }
  catch (e) { say(e.message, 'warn'); }
  load(true);
}
$('create').onclick = async () => {
  const id = $('nv').value, amount = $('na').value.trim();
  if (!id || !amount) return say('Pick a vendor and enter an amount.', 'warn');
  const rail = $('nr').value;
  if (!confirm('Create a PENDING ' + (rail === 'VENMO' ? 'Venmo' : 'PayPal') + ' payout of USD ' + amount + '?')) return;
  try {
    const res = await fetch('/payouts', { method: 'POST', headers: { 'x-api-key': keyEl.value, 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify({ vendorId: id, amount, rail }) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error([].concat(d.message || 'HTTP ' + res.status).join(', '));
    $('na').value = ''; say('Created. Find it under Pending payouts and press Send.', 'ok');
  } catch (e) { say(e.message, 'warn'); }
  load(true);
};
async function send(p, v, name) {
  const amt = net(p);
  if (!confirm('Send ' + amt + ' to ' + name + ' through PayPal to the ' + (p.rail === 'VENMO' ? 'Venmo handle' : 'PayPal email') + ' saved for this vendor? This moves real money.')) return;
  say('Sending...');
  try { const r = await api('POST', '/payouts/' + p.id + '/send'); say('Sent. Status: ' + r.status, 'ok'); }
  catch (e) { say(e.message, 'warn'); }
  load(true);
}
function viaPaypal(p) { return p.rail === 'PAYPAL' || p.rail === 'VENMO'; }
function net(p) { return p.currency + ' ' + (Number(p.amount) - Number(p.feeAmount || 0)).toFixed(2); }
async function setHotel(v) {
  const name = (prompt('Which hotel pays ' + v.name + '? Type the hotel name.') || '').trim();
  if (!name) return;
  try {
    let hotel = (await api('GET', '/hotels')).find((h) => h.name.toLowerCase() === name.toLowerCase());
    if (!confirm('Link ' + v.name + ' to ' + (hotel ? hotel.name : 'a NEW hotel named ' + name) + '? This page cannot change it later.')) return;
    if (!hotel) hotel = await api('POST', '/hotels', { name });
    await api('PUT', '/vendors/' + v.id + '/hotel', { hotelId: hotel.id }); say('Saved.', 'ok');
  } catch (e) { say(e.message, 'warn'); }
  load(true);
}
function showLink(url) { $('link').value = url; $('linkbox').hidden = false; $('link').select(); }
$('copy').onclick = async () => { $('link').select(); try { await navigator.clipboard.writeText($('link').value); say('Link copied.', 'ok'); } catch { say('Copy the selected link.'); } };
$('order').onclick = async () => {
  const vendorId = $('ov').value, amount = $('oa').value.trim(), note = $('on').value.trim();
  if (!vendorId || !amount) return say('Pick a vendor and enter an amount.', 'warn');
  $('order').disabled = true; $('linkbox').hidden = true; say('Asking PayPal...');
  try {
    const r = await api('POST', '/orders', { vendorId, amount, note: note || undefined });
    sessionStorage.setItem('link:' + r.order.id, r.approvalUrl);
    $('oa').value = ''; $('on').value = ''; showLink(r.approvalUrl); say('Order created. Send the link below to the hotel.', 'ok');
  } catch (e) { say(e.message, 'warn'); }
  $('order').disabled = false;
  load(true);
};
async function checkPayment(o) {
  say('Asking PayPal...');
  try { const r = await api('POST', '/orders/' + o.id + '/capture'); say('Order is ' + r.status + '.', 'ok'); }
  catch (e) { say('Not paid yet, or PayPal could not confirm: ' + e.message, 'warn'); }
  load(true);
}
async function complete(o, name) {
  if (!confirm('Is the work by ' + name + ' done? This creates a payout for this order. No money moves until you press Send.')) return;
  say('Saving...');
  try { await api('POST', '/orders/' + o.id + '/complete'); say('Completed. Press Send under Pending payouts.', 'ok'); }
  catch (e) { say(e.message, 'warn'); }
  load(true);
}
const QB_ERRORS = {
  denied: 'Authorization was cancelled in QuickBooks.',
  state: 'The sign-in request expired or did not start in this browser. Press Connect QuickBooks again.',
  params: 'Intuit returned an incomplete response. Try again.',
  company: 'That is not the expected QuickBooks company (QBO_REALM_ID).',
  client: 'Intuit rejected the client ID or secret. Check the production keys on the server.',
  exchange: 'Intuit rejected the authorization code. Check that the redirect URI matches, then try again.',
  server: 'The server could not finish the connection. Check the server logs.',
};
const qbError = new URLSearchParams(location.search).get('qbo_error');
if (location.search) history.replaceState(null, '', location.pathname);
function qbSay(id, t, cls) { const m = $(id); m.textContent = t; m.className = cls || 'muted'; }
if (qbError) qbSay('qbresult', 'QuickBooks connection failed: ' + (QB_ERRORS[qbError] || QB_ERRORS.server), 'warn');
async function qbStatus() {
  try {
    const s = await api('GET', '/quickbooks/status');
    if (s.connected) qbSay('qbstatus', 'QuickBooks Connected', 'ok');
    else if (s.needsReconnect) qbSay('qbstatus', 'QuickBooks needs to be reconnected.', 'warn');
    else if (s.missing.length) qbSay('qbstatus', 'Not set on the server: ' + s.missing.join(', '), 'warn');
    else qbSay('qbstatus', 'QuickBooks is not connected.');
    qbSay('qbinfo', 'Environment: ' + s.environment + (s.realmId ? '. Company ID: ' + s.realmId : '') + '. Redirect URI: ' + (s.redirectUri || 'not set'));
  } catch (e) { qbSay('qbstatus', 'QuickBooks status unavailable: ' + e.message, 'warn'); qbSay('qbinfo', ''); }
}
$('qbconnect').onclick = async () => {
  if (!confirm('Connect QuickBooks? Once connected, a completed payout is recorded in QuickBooks as a bill payment when the vendor has a QuickBooks ID and a matching open bill.')) return;
  sessionStorage.setItem('k', keyEl.value);
  qbSay('qbresult', 'Opening QuickBooks...');
  try { location.assign((await api('GET', '/quickbooks/connect-url')).url); }
  catch (e) { qbSay('qbresult', e.message, 'warn'); }
};
$('qbtest').onclick = async () => {
  qbSay('qbresult', 'Testing...');
  try { const r = await api('POST', '/quickbooks/test'); qbSay('qbresult', 'Test passed: read company "' + r.companyName + '".', 'ok'); }
  catch (e) { qbSay('qbresult', 'Test failed: ' + e.message, 'warn'); }
  qbStatus();
};
$('save').onclick = () => { load(); qbStatus(); };
$('reconcile').onclick = async () => {
  say('Asking PayPal...');
  try { const r = await api('POST', '/payouts/reconcile'); say(r.length ? r.map((x) => x.id.slice(0, 8) + ': ' + x.status).join('; ') : 'Nothing to check.', 'ok'); }
  catch (e) { say(e.message, 'warn'); }
  load(true);
};
if (keyEl.value) { load(); qbStatus(); }
</script></body></html>
`;
