// Blanket Run UI. Plain modules, no build step, so Amplify Hosting can serve the folder as-is.
const API = (window.BLANKET_API || '/api').replace(/\/$/, '');
const POLL_MS = 3000;

const ui = {
  data: null,
  me: localStorage.getItem('br.volunteer') || '',
  selected: new Set(),
  editing: null, // "shelterId|itemType"
  delivering: null, // claimId
  openDonate: new Set(),
  tab: 'points',
  skew: 0,
  lastOk: 0,
};

const $ = (s, el = document) => el.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const label = (t, n) => {
  const it = ui.data?.itemTypes?.[t];
  if (!it) return t;
  return n === 1 ? `${it.label.replace(/s$/, '').toLowerCase()}` : it.label.toLowerCase();
};
const qtyText = (byType) =>
  Object.entries(byType || {})
    .filter(([, q]) => q > 0)
    .map(([t, q]) => `${q} ${label(t, q)}`)
    .join(', ');

const d_label = (t) => ui.data?.itemTypes?.[t]?.label ?? t;

function km(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

// ---------- API ----------
async function api(method, path, body) {
  const res = await fetch(API + path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json.message || `Request failed (${res.status})`);
    Object.assign(err, { status: res.status, problems: json.problems || [], current: json.current });
    throw err;
  }
  return json;
}

async function refresh() {
  try {
    const d = await api('GET', '/state');
    ui.skew = Date.parse(d.serverTime) - Date.now();
    ui.data = d;
    ui.lastOk = Date.now();
    // Drop selections that someone else claimed meanwhile.
    for (const id of [...ui.selected]) {
      const b = d.bundles.find((x) => x.id === id);
      if (!b || b.status !== 'available') {
        ui.selected.delete(id);
        if (b?.claimedBy && b.claimedBy !== ui.me) toast(`${b.claimedBy} just claimed ${id}`, 'It was removed from your run.', 'bad');
      }
    }
    render();
  } catch (e) {
    syncStatus(true);
  }
}

function syncStatus(failed) {
  const el = $('#sync');
  const age = ui.lastOk ? Math.round((Date.now() - ui.lastOk) / 1000) : null;
  const stale = failed || age === null || age > 10;
  el.classList.toggle('stale', stale);
  el.textContent = age === null ? 'Connecting' : stale ? `Offline, last update ${age}s ago` : 'Live';
}

// ---------- actions ----------
function needName() {
  if (ui.me.trim()) return true;
  toast('Enter your name first', 'It shows other volunteers whose run is whose.', 'bad');
  $('#volunteer').focus();
  return false;
}

async function act(fn, success) {
  try {
    const r = await fn();
    if (success) toast(success, '', 'good');
    return r;
  } catch (e) {
    const extra = e.problems?.slice(1).map((p) => p.message).join(' ') || '';
    toast(e.status === 409 ? 'Stock changed' : 'Couldn’t do that', e.message + (extra ? ' ' + extra : ''), 'bad');
    for (const p of e.problems || []) if (p.bundleId) flash(p.bundleId);
    throw e;
  } finally {
    await refresh();
  }
}

function flash(bundleId) {
  requestAnimationFrame(() => {
    const el = document.querySelector(`[data-bundle="${CSS.escape(bundleId)}"]`);
    if (!el) return;
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
  });
}

async function claimSelected(shelterId) {
  if (!needName()) return;
  const bundleIds = [...ui.selected];
  const r = await act(() => api('POST', '/claims', { volunteer: ui.me, shelterId, bundleIds }), 'Run claimed').catch(() => null);
  if (r) {
    ui.selected.clear();
    setTab('runs');
    render();
  }
}

async function raceTest() {
  const d = ui.data;
  if (!d) return;
  // Find an available bundle some shelter still has room for.
  for (const b of [...d.bundles].filter((x) => x.status === 'available').sort((a, b) => a.qty - b.qty)) {
    const target = d.shelters
      .map((s) => ({ s, n: s.needs.find((n) => n.itemType === b.itemType) }))
      .find(({ n }) => n && n.open >= b.qty);
    if (!target) continue;
    const names = ['Asha (test)', 'Ravi (test)'];
    const results = await Promise.allSettled(
      names.map((volunteer) => api('POST', '/claims', { volunteer, shelterId: target.s.id, bundleIds: [b.id] }))
    );
    const winner = names[results.findIndex((r) => r.status === 'fulfilled')];
    const loser = results.find((r) => r.status === 'rejected');
    if (winner && loser) {
      toast(`Both tapped ${b.id} at the same instant`, `${winner} got it. The other volunteer saw: “${loser.reason.message}”`, 'good');
    } else {
      toast('Double-claim test', results.map((r) => (r.status === 'fulfilled' ? 'claimed' : r.reason.message)).join(' / '), 'bad');
    }
    flash(b.id);
    return refresh();
  }
  toast('Nothing to test with', 'No available bundle fits an open request. Reset sample data.', 'bad');
}

// ---------- render ----------
function render() {
  const d = ui.data;
  if (!d) return;
  syncStatus(false);
  renderSafe('#points-list', renderPoints(d));
  renderSafe('#shelters-list', renderShelters(d));
  renderSafe('#runs-list', renderRuns(d));
  $('#log').innerHTML = d.events
    .map((e) => `<li class="${esc(e.kind)}"><time datetime="${esc(e.at)}">${new Date(e.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time><span>${esc(e.message)}</span></li>`)
    .join('');
  const mine = d.claims.filter((c) => c.volunteer === ui.me && ['claimed', 'picked_up'].includes(c.status)).length;
  $('#run-count').textContent = mine ? `(${mine})` : '';
  renderAlerts(d);
  renderTray(d);
}

// Don't wipe a form someone is typing in.
function renderSafe(sel, html) {
  const el = $(sel);
  const a = document.activeElement;
  if (a && el.contains(a) && a.matches('input, select, textarea')) return;
  el.innerHTML = html;
}

function renderPoints(d) {
  return d.points
    .map((p) => {
      const bundles = d.bundles.filter((b) => b.pointId === p.id);
      const live = bundles.filter((b) => b.status !== 'delivered');
      const delivered = bundles.filter((b) => b.status === 'delivered');
      const tags = live
        .map((b) => {
          const taken = b.status !== 'available';
          const sel = ui.selected.has(b.id);
          const inner = `<span class="id">${esc(b.id)}</span><span class="qty">${b.qty}</span><span class="what">${esc(label(b.itemType, b.qty))}</span><span class="note">${esc(
            taken ? (b.claimedBy === ui.me ? 'In your run' : `Claimed by ${b.claimedBy}`) : b.note
          )}</span>`;
          return taken
            ? `<div class="tag taken" data-bundle="${esc(b.id)}">${inner}</div>`
            : `<button type="button" class="tag" data-bundle="${esc(b.id)}" aria-pressed="${sel}" aria-label="${esc(`${b.id}: ${b.qty} ${label(b.itemType, b.qty)}, ${b.note}`)}">${inner}</button>`;
        })
        .join('');
      const typeOpts = Object.entries(d.itemTypes).map(([k, v]) => `<option value="${esc(k)}">${esc(v.label)}</option>`).join('');
      return `<article class="point">
        <div class="point-head"><h3>${esc(p.name)}</h3><p>${esc(p.area)}<br>Open ${esc(p.hours)}</p></div>
        <div class="tags">${tags || '<p class="empty">No stock here right now.</p>'}</div>
        ${delivered.length ? `<p class="delivered-count">${delivered.length} bundle${delivered.length > 1 ? 's' : ''} from here already delivered.</p>` : ''}
        <details class="donate" data-point="${esc(p.id)}" ${ui.openDonate.has(p.id) ? 'open' : ''}>
          <summary>Log a new donation here</summary>
          <form class="donate-form" data-point="${esc(p.id)}">
            <label>Item<select name="itemType">${typeOpts}</select></label>
            <label>How many<input name="qty" type="number" min="1" max="500" required value="10"></label>
            <label>Note<input name="note" maxlength="80" placeholder="Sizes, condition"></label>
            <button class="small" type="submit">Add bundle</button>
          </form>
        </details>
      </article>`;
    })
    .join('');
}

function needRow(s, n) {
  const max = Math.max(n.requested, n.received + n.pledged, 1);
  const pct = (v) => `${(Math.max(0, v) / max) * 100}%`;
  const over = n.open < 0;
  const left = over
    ? `${-n.open} more on the way than needed`
    : n.open === 0
      ? n.requested === 0 ? 'Not needed now' : 'Covered'
      : `${n.open} still needed`;
  const key = `${s.id}|${n.itemType}`;
  const editing = ui.editing === key;
  const pledgedShown = over ? n.requested - n.received : n.pledged;
  return `<div class="need">
    <div class="need-top"><span class="need-name">${esc(d_label(n.itemType))}</span><span class="need-left ${over ? 'over' : n.open === 0 ? 'done' : ''}">${left}</span></div>
    <div class="meter" role="img" aria-label="${esc(`${n.received} received, ${n.pledged} on the way, of ${n.requested} requested`)}">
      <div class="seg received" style="width:${pct(n.received)}"></div>
      <div class="seg pledged" style="width:${pct(Math.max(0, pledgedShown))}"></div>
      ${over ? `<div class="seg excess" style="width:${pct(-n.open)}"></div>` : ''}
    </div>
    <div class="need-meta"><span>${n.received} received, ${n.pledged} on the way, ${n.requested} requested</span>
      ${editing ? '' : `<button type="button" data-edit="${esc(key)}">Change request</button>`}</div>
    ${editing ? `<form class="need-edit" data-shelter="${esc(s.id)}" data-type="${esc(n.itemType)}" data-rv="${n.requestVersion}">
        <label>Total needed <input name="requested" type="number" min="0" max="10000" value="${n.requested}" required></label>
        <button class="small" type="submit">Save</button><button class="small" type="button" data-cancel-edit>Cancel</button>
      </form>` : ''}
  </div>`;
}

function renderShelters(d) {
  const origin = selectionOrigin(d);
  return d.shelters
    .map((s) => {
      const missing = Object.keys(d.itemTypes).filter((t) => !s.needs.some((n) => n.itemType === t));
      const dist = origin ? `${km(origin, s).toFixed(1)} km from ${esc(origin.area)}` : esc(s.area);
      return `<article class="shelter ${s.needs.some((n) => n.open < 0) ? 'over' : ''}">
        <header><h3>${esc(s.name)}</h3><span class="dist">${dist}</span></header>
        ${s.needs.map((n) => needRow(s, n)).join('')}
        ${missing.length ? `<form class="need-add" data-shelter="${esc(s.id)}">
          <select name="itemType" aria-label="Item">${missing.map((t) => `<option value="${esc(t)}">${esc(d.itemTypes[t].label)}</option>`).join('')}</select>
          <input name="requested" type="number" min="1" max="10000" value="10" aria-label="How many">
          <button class="small" type="submit">Add request</button></form>` : ''}
      </article>`;
    })
    .join('');
}

function selectionOrigin(d) {
  const first = d.bundles.find((b) => ui.selected.has(b.id));
  return first ? d.points.find((p) => p.id === first.pointId) : null;
}

function renderRuns(d) {
  const active = d.claims.filter((c) => ['claimed', 'picked_up'].includes(c.status));
  const mine = active.filter((c) => c.volunteer === ui.me);
  const others = active.filter((c) => c.volunteer !== ui.me);
  const done = d.claims.filter((c) => !['claimed', 'picked_up'].includes(c.status)).slice(0, 6);
  const group = (title, list, empty) =>
    `<div class="runs-group"><h3>${title}</h3>${list.length ? list.map((c) => runCard(d, c)).join('') : `<p class="empty">${empty}</p>`}</div>`;
  return (
    group('Your runs', mine, ui.me ? 'No runs yet. Pick bundles from a collection point to start one.' : 'Enter your name at the top to see your runs.') +
    group('Other volunteers', others, 'Nobody else is out right now.') +
    (done.length ? group('Finished', done, '') : '')
  );
}

function runCard(d, c) {
  const shelter = d.shelters.find((s) => s.id === c.shelterId);
  const pts = c.pointIds.map((id) => d.points.find((p) => p.id === id)?.name).filter(Boolean).join(' and ');
  const mine = c.volunteer === ui.me;
  const flag = d.attention.find((a) => a.claimId === c.id);
  const finished = !['claimed', 'picked_up'].includes(c.status);
  const stepIdx = { claimed: 0, picked_up: 1, delivered: 2 }[c.status] ?? -1;
  const steps = ['Claimed', 'Picked up', 'Delivered'].map((s, i) => `<li class="${i <= stepIdx ? 'on' : ''}">${s}</li>`).join('');
  let holdHtml = '';
  if (c.status === 'claimed') {
    const mins = Math.max(0, Math.round((Date.parse(c.holdUntil) - (Date.now() + ui.skew)) / 60000));
    holdHtml = `<span class="hold ${mins <= 5 ? 'low' : ''}">Held for ${mins} more min</span>`;
  }
  const statusWord = { released: 'Released', expired: 'Expired, back in stock', delivered: 'Delivered' }[c.status];
  let divert = '';
  if (flag) {
    const best = flag.alternatives.find((a) => a.open >= flag.divertQty);
    const divertList = flag.divertBundleIds.join(', ');
    const opts = flag.alternatives
      .map((a) => `<option value="${esc(a.shelterId)}" ${a.open < flag.divertQty ? 'disabled' : ''} ${best && a.shelterId === best.shelterId ? 'selected' : ''}>${esc(a.name)}, ${a.km} km, needs ${a.open}</option>`)
      .join('');
    divert = `<div class="divert">
      <p><b>${esc(shelter?.name)} lowered its request.</b> It now has ${flag.excess} ${esc(label(flag.itemType, flag.excess))} more on the way than it needs. ${
        mine ? `Divert ${esc(divertList)} (${flag.divertQty} ${esc(label(flag.itemType, flag.divertQty))}) to a shelter that still needs them.` : `${esc(c.volunteer)} has been asked to divert ${esc(divertList)}.`
      }</p>
      ${mine && opts ? `<div class="run-actions"><select data-divert-to="${esc(c.id)}" aria-label="Divert to">${opts}</select>
        <button type="button" class="warn" data-divert="${esc(c.id)}" data-bundles="${esc(flag.divertBundleIds.join(','))}">Divert ${esc(divertList)}</button></div>` : ''}
      ${mine && !opts ? '<p>No other shelter needs these right now. Deliver what you can, then release the rest.</p>' : ''}
    </div>`;
  }
  let actions = '';
  if (mine && !finished) {
    if (c.status === 'claimed') actions += `<button type="button" class="primary" data-pickup="${esc(c.id)}">Mark picked up</button>`;
    if (c.status === 'picked_up') actions += `<button type="button" class="primary" data-deliver="${esc(c.id)}">Mark delivered</button>`;
    actions += `<button type="button" class="small" data-release="${esc(c.id)}">Release</button>`;
  }
  const deliverForm =
    ui.delivering === c.id
      ? `<form class="deliver-form" data-claim="${esc(c.id)}">
        ${Object.entries(c.qtyByType).map(([t, q]) => `<label>${esc(d_label(t))} handed over<input type="number" name="${esc(t)}" min="0" max="${q}" value="${q}"></label>`).join('')}
        <button class="primary" type="submit">Confirm delivery</button><button class="small" type="button" data-cancel-deliver>Cancel</button></form>`
      : '';
  return `<article class="run ${mine ? 'mine' : ''} ${flag ? 'attention' : ''} ${finished ? 'done' : ''}" id="run-${esc(c.id)}">
    <div class="run-top"><strong>${esc(qtyText(c.qtyByType))}</strong><span class="run-id">${esc(c.id)}</span></div>
    <p class="route">${esc(mine ? 'You' : c.volunteer)}: ${esc(pts)} to <b>${esc(shelter?.name)}</b>${c.reroutedFrom ? ' (rerouted)' : ''}</p>
    ${finished && statusWord ? `<p class="hold">${statusWord}</p>` : `<ol class="steps">${steps}</ol>`}
    ${divert}
    ${actions || holdHtml ? `<div class="run-actions">${actions}${holdHtml}</div>` : ''}
    ${deliverForm}
  </article>`;
}

function renderAlerts(d) {
  const mine = d.attention.filter((a) => a.volunteer === ui.me);
  $('#alerts').innerHTML = mine.length
    ? `<p>${esc(mine[0].shelterName)} needs fewer ${esc(label(mine[0].itemType))} than your run carries. <button type="button" data-goto="${esc(mine[0].claimId)}">Show run</button></p>`
    : '';
}

function renderTray(d) {
  const tray = $('#tray');
  const picked = d.bundles.filter((b) => ui.selected.has(b.id));
  tray.hidden = !picked.length;
  if (!picked.length) return;
  const byType = {};
  for (const b of picked) byType[b.itemType] = (byType[b.itemType] || 0) + b.qty;
  $('#tray-count').textContent = `${picked.length} bundle${picked.length > 1 ? 's' : ''}:`;
  $('#tray-items').textContent = qtyText(byType);
  const origin = selectionOrigin(d);
  const options = d.shelters
    .map((s) => {
      const fits = Object.entries(byType).every(([t, q]) => (s.needs.find((n) => n.itemType === t)?.open ?? 0) >= q);
      const short = Object.entries(byType)
        .map(([t]) => `${Math.max(0, s.needs.find((n) => n.itemType === t)?.open ?? 0)} ${label(t)}`)
        .join(', ');
      return { s, fits, short, dist: origin ? km(origin, s) : 0 };
    })
    .sort((a, b) => b.fits - a.fits || a.dist - b.dist);
  const sel = $('#tray-shelter');
  const prev = sel.value;
  if (document.activeElement === sel) return;
  sel.innerHTML = options
    .map((o) => `<option value="${esc(o.s.id)}" ${o.fits ? '' : 'disabled'}>${esc(o.s.name)}, ${o.dist.toFixed(1)} km. ${o.fits ? 'Needs' : 'Only needs'} ${esc(o.short)}</option>`)
    .join('');
  const firstFit = options.find((o) => o.fits);
  if (options.some((o) => o.fits && o.s.id === prev)) sel.value = prev;
  else if (firstFit) sel.value = firstFit.s.id;
  $('#tray button[type=submit]').disabled = !firstFit;
}

// ---------- toasts & tabs ----------
function toast(title, body, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.innerHTML = `<b>${esc(title)}</b>${body ? `<span>${esc(body)}</span>` : ''}`;
  $('#toasts').prepend(el);
  setTimeout(() => el.remove(), kind === 'bad' ? 7000 : 4500);
}

function setTab(tab) {
  ui.tab = tab;
  document.querySelectorAll('.tabs button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === tab)));
  document.querySelectorAll('.col').forEach((c) => c.classList.toggle('active', c.dataset.col === tab));
}

// ---------- events ----------
document.addEventListener('click', async (e) => {
  const t = e.target.closest('button');
  if (!t) return;
  const d = t.dataset;
  if (d.bundle) {
    ui.selected.has(d.bundle) ? ui.selected.delete(d.bundle) : ui.selected.add(d.bundle);
    return render();
  }
  if (d.tab) return setTab(d.tab);
  if (d.edit) { ui.editing = d.edit; render(); return $('.need-edit input')?.focus(); }
  if ('cancelEdit' in d) { ui.editing = null; return render(); }
  if ('cancelDeliver' in d) { ui.delivering = null; return render(); }
  if (d.pickup) return act(() => api('POST', `/claims/${d.pickup}/pickup`, { volunteer: ui.me }), 'Marked as picked up').catch(() => {});
  if (d.deliver) { ui.delivering = d.deliver; return render(); }
  if (d.release) return act(() => api('POST', `/claims/${d.release}/release`, { volunteer: ui.me }), 'Run released; bundles are back in stock').catch(() => {});
  if (d.divert) {
    const to = document.querySelector(`[data-divert-to="${CSS.escape(d.divert)}"]`)?.value;
    return act(() => api('POST', `/claims/${d.divert}/reroute`, { volunteer: ui.me, shelterId: to, bundleIds: d.bundles.split(',') }), 'Bundles diverted').catch(() => {});
  }
  if (d.goto) { setTab('runs'); document.getElementById(`run-${d.goto}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
});

document.addEventListener('submit', async (e) => {
  const f = e.target;
  e.preventDefault();
  if (f.id === 'tray') return claimSelected($('#tray-shelter').value);
  if (f.classList.contains('need-edit')) {
    const requested = Number(new FormData(f).get('requested'));
    try {
      await act(() => api('PUT', `/shelters/${f.dataset.shelter}/needs/${f.dataset.type}`, { requested, expectedRequestVersion: Number(f.dataset.rv), actor: ui.me || 'Shelter' }), 'Request updated');
      ui.editing = null;
      render();
    } catch {}
    return;
  }
  if (f.classList.contains('need-add')) {
    const fd = new FormData(f);
    return act(() => api('PUT', `/shelters/${f.dataset.shelter}/needs/${fd.get('itemType')}`, { requested: Number(fd.get('requested')), actor: ui.me || 'Shelter' }), 'Request added').catch(() => {});
  }
  if (f.classList.contains('donate-form')) {
    const fd = new FormData(f);
    document.activeElement?.blur();
    return act(() => api('POST', '/bundles', { pointId: f.dataset.point, itemType: fd.get('itemType'), qty: Number(fd.get('qty')), note: fd.get('note'), actor: ui.me || 'Volunteer' }), 'Bundle added').catch(() => {});
  }
  if (f.classList.contains('deliver-form')) {
    const deliveredByType = Object.fromEntries([...new FormData(f)].map(([k, v]) => [k, Number(v)]));
    document.activeElement?.blur();
    try {
      await act(() => api('POST', `/claims/${f.dataset.claim}/deliver`, { volunteer: ui.me, deliveredByType }), 'Delivered. Thank you.');
      ui.delivering = null;
      render();
    } catch {}
  }
});

document.addEventListener('toggle', (e) => {
  if (e.target.matches('details.donate')) e.target.open ? ui.openDonate.add(e.target.dataset.point) : ui.openDonate.delete(e.target.dataset.point);
}, true);

$('#tray-clear').addEventListener('click', () => { ui.selected.clear(); render(); });
$('#race').addEventListener('click', raceTest);
$('#reset').addEventListener('click', () => act(() => api('POST', '/reset'), 'Sample data restored').catch(() => {}));
const nameInput = $('#volunteer');
nameInput.value = ui.me;
nameInput.addEventListener('change', () => {
  ui.me = nameInput.value.trim();
  localStorage.setItem('br.volunteer', ui.me);
  render();
});

setTab('points');
refresh();
setInterval(() => (document.hidden ? syncStatus(false) : refresh()), POLL_MS);
document.addEventListener('visibilitychange', () => !document.hidden && refresh());
