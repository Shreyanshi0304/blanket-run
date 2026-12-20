import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';
import { useBoard, useNow, useStoredState, useToasts } from './hooks.js';
import { ACTIVE, km, planRun, qtyText, shelterFits, sumByType, itemWord } from './lib.js';
import Header from './components/Header.jsx';
import Stock from './components/Stock.jsx';
import Shelters from './components/Shelters.jsx';
import Runs from './components/Runs.jsx';
import RouteMap from './components/RouteMap.jsx';
import ClaimTray from './components/ClaimTray.jsx';
import ActivityLog from './components/ActivityLog.jsx';
import Toasts from './components/Toasts.jsx';

const TABS = [
  ['points', 'Stock'],
  ['shelters', 'Shelters'],
  ['runs', 'Runs'],
];

export default function App() {
  const { data, refresh, lastOk, failed, skew } = useBoard();
  const { toasts, push } = useToasts();
  const now = useNow();
  const [me, setMe] = useStoredState('br.volunteer', '');
  const [selected, setSelected] = useState(() => new Set());
  const [trayShelterId, setTrayShelterId] = useState('');
  const [tab, setTab] = useState('points');
  const [editing, setEditing] = useState(null);
  const [delivering, setDelivering] = useState(null);
  const [highlight, setHighlight] = useState(null);
  const [flashIds, setFlashIds] = useState(() => new Set());
  const nameRef = useRef(null);

  const flash = useCallback((ids) => {
    setFlashIds(new Set(ids));
    setTimeout(() => setFlashIds(new Set()), 1000);
  }, []);

  // Someone else claimed a bundle you had picked: take it out of your run and say who.
  useEffect(() => {
    if (!data || !selected.size) return;
    const gone = [...selected].filter((id) => data.bundles.find((b) => b.id === id)?.status !== 'available');
    if (!gone.length) return;
    for (const id of gone) {
      const b = data.bundles.find((x) => x.id === id);
      if (b?.claimedBy && b.claimedBy !== me) push(`${b.claimedBy} just claimed ${id}`, 'It was taken out of your run.', 'bad');
    }
    flash(gone);
    setSelected((prev) => {
      const next = new Set(prev);
      gone.forEach((id) => next.delete(id));
      return next;
    });
  }, [data, selected, me, push, flash]);

  // Every write goes through here: one place for success and conflict messages.
  const act = useCallback(
    async (fn, success) => {
      try {
        const r = await fn();
        if (success) push(success, '', 'good');
        return r;
      } catch (e) {
        const extra = e.problems?.slice(1).map((p) => p.message).join(' ') || '';
        push(e.status === 409 ? 'Stock changed' : 'Couldn’t do that', e.message + (extra ? ` ${extra}` : ''), 'bad');
        const ids = (e.problems || []).filter((p) => p.bundleId).map((p) => p.bundleId);
        if (ids.length) flash(ids);
        throw e;
      } finally {
        await refresh(true);
      }
    },
    [push, refresh, flash]
  );
  const quiet = (p) => p.catch(() => {});

  const requireName = () => {
    if (me.trim()) return true;
    push('Enter your name first', 'It shows other volunteers whose run is whose.', 'bad');
    nameRef.current?.focus();
    return false;
  };

  // ----- derived -----
  const selectedBundles = useMemo(() => (data ? data.bundles.filter((b) => selected.has(b.id)) : []), [data, selected]);
  const origin = useMemo(
    () => (data && selectedBundles.length ? data.points.find((p) => p.id === selectedBundles[0].pointId) : null),
    [data, selectedBundles]
  );
  const trayOptions = useMemo(() => {
    if (!data || !selectedBundles.length) return [];
    const byType = sumByType(selectedBundles);
    return data.shelters
      .map((s) => ({ shelter: s, fits: shelterFits(s, byType), dist: origin ? km(origin, s) : 0 }))
      .sort((a, b) => Number(b.fits) - Number(a.fits) || a.dist - b.dist);
  }, [data, selectedBundles, origin]);
  const effectiveShelterId =
    trayOptions.find((o) => o.fits && o.shelter.id === trayShelterId)?.shelter.id ?? trayOptions.find((o) => o.fits)?.shelter.id ?? '';

  const myFlags = data ? data.attention.filter((a) => a.volunteer === me) : [];
  const stats = useMemo(() => {
    if (!data) return null;
    const delivered = data.claims
      .filter((c) => c.status === 'delivered')
      .reduce((sum, c) => sum + Object.values(c.deliveredByType || {}).reduce((a, b) => a + b, 0), 0);
    return { delivered, onRoad: data.claims.filter((c) => ACTIVE.includes(c.status)).length };
  }, [data]);

  // ----- actions -----
  const toggleBundle = (id) =>
    setSelected((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  const claim = async () => {
    if (!requireName() || !effectiveShelterId) return;
    try {
      await act(() => api('POST', '/claims', { volunteer: me, shelterId: effectiveShelterId, bundleIds: [...selected] }), 'Run claimed');
      setSelected(new Set());
      setTab('runs');
    } catch {
      /* message already shown */
    }
  };

  const suggest = (pointId) => {
    const plan = planRun(data, pointId);
    if (!plan) {
      push('Nothing to suggest here', 'No shelter needs what this point has right now.', 'bad');
      return;
    }
    setSelected(new Set(plan.bundleIds));
    setTrayShelterId(plan.shelterId);
    push('Run suggested', `${qtyText(data.itemTypes, plan.byType)} for ${plan.shelterName}, ${plan.km.toFixed(1)} km away. Check it, then choose Claim run.`, 'good');
  };

  const raceTest = async () => {
    if (!data) return;
    const candidates = data.bundles.filter((b) => b.status === 'available').sort((a, b) => a.qty - b.qty);
    for (const b of candidates) {
      const target = data.shelters.find((s) => (s.needs.find((n) => n.itemType === b.itemType)?.open ?? 0) >= b.qty);
      if (!target) continue;
      const names = ['Asha (test)', 'Ravi (test)'];
      const results = await Promise.allSettled(
        names.map((volunteer) => api('POST', '/claims', { volunteer, shelterId: target.id, bundleIds: [b.id] }))
      );
      const winner = names[results.findIndex((r) => r.status === 'fulfilled')];
      const loser = results.find((r) => r.status === 'rejected');
      if (winner && loser) push(`Both tapped ${b.id} at the same instant`, `${winner} got it. The other volunteer saw: “${loser.reason.message}”`, 'good');
      else push('Double-claim test', results.map((r) => (r.status === 'fulfilled' ? 'Claimed' : r.reason.message)).join(' / '), 'bad');
      flash([b.id]);
      await refresh(true);
      return;
    }
    push('Nothing to test with', 'No available bundle fits an open request. Choose Reset sample data.', 'bad');
  };

  const showRun = (id) => {
    setTab('runs');
    requestAnimationFrame(() => document.getElementById(`run-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  };
  const showPlace = (kind, id) => {
    setTab(kind === 'point' ? 'points' : 'shelters');
    requestAnimationFrame(() => document.getElementById(`${kind}-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  };

  const runActions = {
    pickup: (id) => quiet(act(() => api('POST', `/claims/${id}/pickup`, { volunteer: me }), 'Marked as picked up')),
    release: (id) => quiet(act(() => api('POST', `/claims/${id}/release`, { volunteer: me }), 'Run released. Its bundles are back in stock.')),
    deliver: async (id, deliveredByType) => {
      await act(() => api('POST', `/claims/${id}/deliver`, { volunteer: me, deliveredByType }), 'Delivered. Thank you.');
      setDelivering(null);
    },
    divert: (id, shelterId, bundleIds) =>
      quiet(act(() => api('POST', `/claims/${id}/reroute`, { volunteer: me, shelterId, bundleIds }), 'Bundles diverted')),
  };

  const needActions = {
    save: async (shelterId, itemType, requested, requestVersion) => {
      await act(
        () => api('PUT', `/shelters/${shelterId}/needs/${itemType}`, { requested, expectedRequestVersion: requestVersion, actor: me || 'Shelter' }),
        'Request updated'
      );
      setEditing(null);
    },
    add: (shelterId, itemType, requested) =>
      act(() => api('PUT', `/shelters/${shelterId}/needs/${itemType}`, { requested, actor: me || 'Shelter' }), 'Request added'),
  };

  const donate = (pointId, { itemType, qty, note }) =>
    act(() => api('POST', '/bundles', { pointId, itemType, qty, note, actor: me || 'Volunteer' }), 'Bundle added');

  const reset = () => {
    setSelected(new Set());
    quiet(act(() => api('POST', '/reset'), 'Sample data loaded'));
  };

  // ----- render -----
  const header = (
    <Header
      me={me}
      setMe={setMe}
      nameRef={nameRef}
      stats={stats}
      backend={data?.backend}
      lastOk={lastOk}
      failed={failed}
      now={now}
      onRace={raceTest}
      onReset={reset}
    />
  );

  if (!data) {
    return (
      <>
        {header}
        <main className="loading">
          {failed ? (
            <p>
              Can’t reach the Blanket Run API. If you’re running locally, start it with <code>npm run dev</code> in the project folder.
            </p>
          ) : (
            <p>Loading the board…</p>
          )}
        </main>
      </>
    );
  }

  const activeMine = data.claims.filter((c) => c.volunteer === me && ACTIVE.includes(c.status)).length;

  return (
    <>
      {header}
      {myFlags.length > 0 && (
        <div className="alerts" role="alert">
          <p>
            {myFlags[0].shelterName} needs fewer {itemWord(data.itemTypes, myFlags[0].itemType)} than your run carries.
            <button type="button" onClick={() => showRun(myFlags[0].claimId)}>
              Show run
            </button>
          </p>
        </div>
      )}

      <nav className="tabs" aria-label="Sections">
        {TABS.map(([id, label]) => (
          <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>
            {label}
            {id === 'runs' && activeMine ? ` (${activeMine})` : ''}
          </button>
        ))}
      </nav>

      <main className="board">
        <section className={`col${tab === 'points' ? ' active' : ''}`} aria-labelledby="h-points">
          <h2 id="h-points">Collection points</h2>
          <p className="hint">Tap bundles to load a run, or let Blanket Run suggest one.</p>
          <Stock data={data} me={me} selected={selected} flashIds={flashIds} onToggle={toggleBundle} onSuggest={suggest} onDonate={donate} />
        </section>

        <section className={`col${tab === 'shelters' ? ' active' : ''}`} aria-labelledby="h-shelters">
          <h2 id="h-shelters">Shelter requests</h2>
          <div className="legend" aria-hidden="true">
            <span>
              <i className="sw received" />
              Received
            </span>
            <span>
              <i className="sw pledged" />
              On the way
            </span>
            <span>
              <i className="sw open" />
              Still needed
            </span>
          </div>
          <Shelters data={data} origin={origin} editing={editing} setEditing={setEditing} actions={needActions} />
        </section>

        <section className={`col${tab === 'runs' ? ' active' : ''}`} aria-labelledby="h-runs">
          <h2 id="h-runs">On the road</h2>
          <RouteMap
            data={data}
            selectedBundles={selectedBundles}
            trayShelterId={effectiveShelterId}
            highlight={highlight}
            setHighlight={setHighlight}
            onRun={showRun}
            onPlace={showPlace}
          />
          <Runs
            data={data}
            me={me}
            skew={skew}
            now={now}
            delivering={delivering}
            setDelivering={setDelivering}
            highlight={highlight}
            setHighlight={setHighlight}
            actions={runActions}
          />
          <h2 className="log-h">Activity</h2>
          <ActivityLog events={data.events} />
        </section>
      </main>

      {selectedBundles.length > 0 && (
        <ClaimTray
          data={data}
          bundles={selectedBundles}
          options={trayOptions}
          value={effectiveShelterId}
          onChange={setTrayShelterId}
          onClear={() => setSelected(new Set())}
          onClaim={claim}
        />
      )}
      <Toasts toasts={toasts} lifted={selectedBundles.length > 0} />
    </>
  );
}
