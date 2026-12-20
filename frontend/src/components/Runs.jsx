import { useState } from 'react';
import { ACTIVE, holdMinutesLeft, itemTitle, itemWord, qtyText } from '../lib.js';

export default function Runs({ data, me, skew, now, delivering, setDelivering, highlight, setHighlight, actions }) {
  const active = data.claims.filter((c) => ACTIVE.includes(c.status));
  const mine = active.filter((c) => c.volunteer === me);
  const others = active.filter((c) => c.volunteer !== me);
  const done = data.claims.filter((c) => !ACTIVE.includes(c.status)).slice(0, 6);
  const card = (c) => (
    <RunCard
      key={c.id}
      run={c}
      data={data}
      me={me}
      skew={skew}
      now={now}
      delivering={delivering === c.id}
      setDelivering={setDelivering}
      highlighted={highlight === c.id}
      setHighlight={setHighlight}
      actions={actions}
    />
  );
  return (
    <>
      <div className="runs-group">
        <h3>Your runs</h3>
        {mine.length ? (
          mine.map(card)
        ) : (
          <p className="empty">
            {me ? 'No runs yet. Pick bundles at a collection point, or choose Suggest a run.' : 'Enter your name at the top to see your runs.'}
          </p>
        )}
      </div>
      <div className="runs-group">
        <h3>Other volunteers</h3>
        {others.length ? others.map(card) : <p className="empty">Nobody else is out right now.</p>}
      </div>
      {done.length > 0 && (
        <div className="runs-group">
          <h3>Finished</h3>
          {done.map(card)}
        </div>
      )}
    </>
  );
}

const STEPS = ['Claimed', 'Picked up', 'Delivered'];
const FINISHED_WORD = { released: 'Released', expired: 'Expired, back in stock', delivered: 'Delivered' };

function RunCard({ run: c, data, me, skew, now, delivering, setDelivering, highlighted, setHighlight, actions }) {
  void now; // re-render every second keeps the hold timer current
  const shelter = data.shelters.find((s) => s.id === c.shelterId);
  const points = c.pointIds.map((id) => data.points.find((p) => p.id === id)?.name).filter(Boolean).join(' and ');
  const mine = c.volunteer === me;
  const flag = data.attention.find((a) => a.claimId === c.id);
  const finished = !ACTIVE.includes(c.status);
  const stepIdx = { claimed: 0, picked_up: 1, delivered: 2 }[c.status] ?? -1;
  const mins = c.status === 'claimed' ? holdMinutesLeft(c, skew) : null;
  const cls = ['run', mine && 'mine', flag && 'attention', finished && 'done', highlighted && 'hl'].filter(Boolean).join(' ');

  return (
    <article className={cls} id={`run-${c.id}`} onMouseEnter={() => setHighlight(c.id)} onMouseLeave={() => setHighlight(null)}>
      <div className="run-top">
        <strong>{qtyText(data.itemTypes, c.qtyByType)}</strong>
        <span className="run-id">{c.id}</span>
      </div>
      <p className="route">
        {mine ? 'You' : c.volunteer}: {points} to <b>{shelter?.name}</b>
        {c.reroutedFrom ? ' (rerouted)' : ''}
      </p>
      {finished ? (
        <p className="hold">{FINISHED_WORD[c.status]}</p>
      ) : (
        <ol className="steps">
          {STEPS.map((s, i) => (
            <li key={s} className={i <= stepIdx ? 'on' : ''}>
              {s}
            </li>
          ))}
        </ol>
      )}
      {flag && <DivertBox run={c} flag={flag} shelter={shelter} mine={mine} itemTypes={data.itemTypes} onDivert={actions.divert} />}
      {!finished && (mine || mins !== null) && (
        <div className="run-actions">
          {mine && c.status === 'claimed' && (
            <button type="button" className="primary" onClick={() => actions.pickup(c.id)}>
              Mark picked up
            </button>
          )}
          {mine && c.status === 'picked_up' && !delivering && (
            <button type="button" className="primary" onClick={() => setDelivering(c.id)}>
              Mark delivered
            </button>
          )}
          {mine && (
            <button type="button" className="small" onClick={() => actions.release(c.id)}>
              Release
            </button>
          )}
          {mins !== null && <span className={`hold${mins <= 5 ? ' low' : ''}`}>Held for {mins} more min</span>}
        </div>
      )}
      {delivering && <DeliverForm run={c} itemTypes={data.itemTypes} onDeliver={actions.deliver} onCancel={() => setDelivering(null)} />}
    </article>
  );
}

function DivertBox({ run, flag, shelter, mine, itemTypes, onDivert }) {
  const best = flag.alternatives.find((a) => a.open >= flag.divertQty);
  const [to, setTo] = useState(best?.shelterId ?? '');
  const target = flag.alternatives.find((a) => a.shelterId === to && a.open >= flag.divertQty) ? to : (best?.shelterId ?? '');
  const list = flag.divertBundleIds.join(', ');
  const word = (n) => itemWord(itemTypes, flag.itemType, n);
  return (
    <div className="divert">
      <p>
        <b>{shelter?.name} lowered its request.</b> It now has {flag.excess} {word(flag.excess)} more on the way than it needs.{' '}
        {mine
          ? `Divert ${list} (${flag.divertQty} ${word(flag.divertQty)}) to a shelter that still needs them.`
          : `${run.volunteer} has been asked to divert ${list}.`}
      </p>
      {mine && best && (
        <div className="run-actions">
          <select aria-label="Divert to" value={target} onChange={(e) => setTo(e.target.value)}>
            {flag.alternatives.map((a) => (
              <option key={a.shelterId} value={a.shelterId} disabled={a.open < flag.divertQty}>
                {a.name}, {a.km} km, needs {a.open}
              </option>
            ))}
          </select>
          <button type="button" className="warn" onClick={() => onDivert(run.id, target, flag.divertBundleIds)}>
            Divert {list}
          </button>
        </div>
      )}
      {mine && !best && <p>No other shelter needs these right now. Deliver what the shelter will take, then release the rest.</p>}
    </div>
  );
}

function DeliverForm({ run, itemTypes, onDeliver, onCancel }) {
  const [counts, setCounts] = useState(() => Object.fromEntries(Object.entries(run.qtyByType).map(([t, q]) => [t, String(q)])));
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await onDeliver(run.id, Object.fromEntries(Object.entries(counts).map(([t, v]) => [t, Number(v)])));
    } catch {
      /* message already shown */
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="deliver-form" onSubmit={submit}>
      {Object.entries(run.qtyByType).map(([t, q]) => (
        <label key={t}>
          {itemTitle(itemTypes, t)} handed over
          <input
            type="number"
            min="0"
            max={q}
            value={counts[t]}
            onChange={(e) => setCounts((c) => ({ ...c, [t]: e.target.value }))}
          />
        </label>
      ))}
      <button className="primary" type="submit" disabled={busy}>
        Confirm delivery
      </button>
      <button className="small" type="button" onClick={onCancel}>
        Cancel
      </button>
    </form>
  );
}
