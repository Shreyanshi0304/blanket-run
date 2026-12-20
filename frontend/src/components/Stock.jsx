import { useState } from 'react';
import { itemWord } from '../lib.js';

export default function Stock({ data, me, selected, flashIds, onToggle, onSuggest, onDonate }) {
  if (!data.points.length) {
    return (
      <p className="empty">
        The board is empty. Choose <b>Reset sample data</b> at the top to load sample stock and shelters.
      </p>
    );
  }
  return data.points.map((p) => (
    <PointCard
      key={p.id}
      point={p}
      bundles={data.bundles.filter((b) => b.pointId === p.id)}
      itemTypes={data.itemTypes}
      me={me}
      selected={selected}
      flashIds={flashIds}
      onToggle={onToggle}
      onSuggest={onSuggest}
      onDonate={onDonate}
    />
  ));
}

function PointCard({ point, bundles, itemTypes, me, selected, flashIds, onToggle, onSuggest, onDonate }) {
  const live = bundles.filter((b) => b.status !== 'delivered');
  const delivered = bundles.length - live.length;
  const available = live.some((b) => b.status === 'available');
  return (
    <article className="point" id={`point-${point.id}`}>
      <div className="point-head">
        <div>
          <h3>{point.name}</h3>
          <p className="point-meta">
            {point.area}, open {point.hours}
          </p>
        </div>
        <button type="button" className="small" disabled={!available} onClick={() => onSuggest(point.id)}>
          Suggest a run
        </button>
      </div>
      <div className="tags">
        {live.length ? (
          live.map((b) => (
            <BundleTag
              key={b.id}
              b={b}
              itemTypes={itemTypes}
              me={me}
              selected={selected.has(b.id)}
              flash={flashIds.has(b.id)}
              onToggle={onToggle}
            />
          ))
        ) : (
          <p className="empty">No stock here right now.</p>
        )}
      </div>
      {delivered > 0 && (
        <p className="delivered-count">
          {delivered} bundle{delivered > 1 ? 's' : ''} from here already delivered.
        </p>
      )}
      <DonateForm pointId={point.id} itemTypes={itemTypes} onDonate={onDonate} />
    </article>
  );
}

function BundleTag({ b, itemTypes, me, selected, flash, onToggle }) {
  const taken = b.status !== 'available';
  const what = itemWord(itemTypes, b.itemType, b.qty);
  const cls = `tag${taken ? ' taken' : ''}${flash ? ' flash' : ''}`;
  const inner = (
    <>
      <span className="id">{b.id}</span>
      <span className="qty">{b.qty}</span>
      <span className="what">{what}</span>
      <span className="note">{taken ? (b.claimedBy === me ? 'In your run' : `Claimed by ${b.claimedBy}`) : b.note}</span>
    </>
  );
  if (taken) {
    return (
      <div className={cls} data-bundle={b.id}>
        {inner}
      </div>
    );
  }
  return (
    <button
      type="button"
      className={cls}
      data-bundle={b.id}
      aria-pressed={selected}
      aria-label={`${b.id}: ${b.qty} ${what}${b.note ? `, ${b.note}` : ''}`}
      onClick={() => onToggle(b.id)}
    >
      {inner}
    </button>
  );
}

function DonateForm({ pointId, itemTypes, onDonate }) {
  const [open, setOpen] = useState(false);
  const [itemType, setItemType] = useState(Object.keys(itemTypes)[0]);
  const [qty, setQty] = useState('10');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await onDonate(pointId, { itemType, qty: Number(qty), note });
      setNote('');
    } catch {
      /* message already shown */
    } finally {
      setBusy(false);
    }
  };

  return (
    <details className="donate" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Log a new donation here</summary>
      <form className="donate-form" onSubmit={submit}>
        <label>
          Item
          <select value={itemType} onChange={(e) => setItemType(e.target.value)}>
            {Object.entries(itemTypes).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          How many
          <input type="number" min="1" max="500" required value={qty} onChange={(e) => setQty(e.target.value)} />
        </label>
        <label>
          Note
          <input className="note-input" maxLength={80} placeholder="Sizes, condition" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button className="small" type="submit" disabled={busy}>
          Add bundle
        </button>
      </form>
    </details>
  );
}
