import { useState } from 'react';
import { itemTitle, km } from '../lib.js';

export default function Shelters({ data, origin, editing, setEditing, actions }) {
  if (!data.shelters.length) return <p className="empty">No shelters yet.</p>;
  return data.shelters.map((s) => (
    <ShelterCard key={s.id} shelter={s} itemTypes={data.itemTypes} origin={origin} editing={editing} setEditing={setEditing} actions={actions} />
  ));
}

function ShelterCard({ shelter: s, itemTypes, origin, editing, setEditing, actions }) {
  const over = s.needs.some((n) => n.open < 0);
  const missing = Object.keys(itemTypes).filter((t) => !s.needs.some((n) => n.itemType === t));
  return (
    <article className={`shelter${over ? ' over' : ''}`} id={`shelter-${s.id}`}>
      <header>
        <h3>{s.name}</h3>
        <span className="dist">{origin ? `${km(origin, s).toFixed(1)} km from ${origin.area}` : s.area}</span>
      </header>
      {s.needs.map((n) => (
        <NeedRow
          key={n.itemType}
          shelter={s}
          need={n}
          itemTypes={itemTypes}
          editing={editing === `${s.id}|${n.itemType}`}
          onEdit={() => setEditing(`${s.id}|${n.itemType}`)}
          onCancel={() => setEditing(null)}
          onSave={actions.save}
        />
      ))}
      {missing.length > 0 && <AddNeedForm shelterId={s.id} missing={missing} itemTypes={itemTypes} onAdd={actions.add} />}
    </article>
  );
}

function NeedRow({ shelter, need: n, itemTypes, editing, onEdit, onCancel, onSave }) {
  const max = Math.max(n.requested, n.received + n.pledged, 1);
  const pct = (v) => `${(Math.max(0, v) / max) * 100}%`;
  const over = n.open < 0;
  const left = over
    ? `${-n.open} more on the way than needed`
    : n.open === 0
      ? n.requested === 0
        ? 'Not needed now'
        : 'Covered'
      : `${n.open} still needed`;
  const pledgedInRequest = over ? Math.max(0, n.requested - n.received) : n.pledged;
  return (
    <div className="need">
      <div className="need-top">
        <span className="need-name">{itemTitle(itemTypes, n.itemType)}</span>
        <span className={`need-left${over ? ' over' : n.open === 0 ? ' done' : ''}`}>{left}</span>
      </div>
      <div className="meter" role="img" aria-label={`${n.received} received, ${n.pledged} on the way, of ${n.requested} requested`}>
        <div className="seg received" style={{ width: pct(n.received) }} />
        <div className="seg pledged" style={{ width: pct(pledgedInRequest) }} />
        {over && <div className="seg excess" style={{ width: pct(-n.open) }} />}
      </div>
      <div className="need-meta">
        <span>
          {n.received} received, {n.pledged} on the way, {n.requested} requested
        </span>
        {!editing && (
          <button type="button" onClick={onEdit}>
            Change request
          </button>
        )}
      </div>
      {editing && <NeedEditForm shelter={shelter} need={n} onCancel={onCancel} onSave={onSave} />}
    </div>
  );
}

function NeedEditForm({ shelter, need, onCancel, onSave }) {
  const [value, setValue] = useState(String(need.requested));
  // Remember the version the coordinator was looking at when they started editing.
  const [version] = useState(need.requestVersion);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await onSave(shelter.id, need.itemType, Number(value), version);
    } catch {
      /* message already shown; form stays open */
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="need-edit" onSubmit={submit}>
      <label>
        Total needed{' '}
        <input type="number" min="0" max="10000" required autoFocus value={value} onChange={(e) => setValue(e.target.value)} />
      </label>
      <button className="small" type="submit" disabled={busy}>
        Save
      </button>
      <button className="small" type="button" onClick={onCancel}>
        Cancel
      </button>
    </form>
  );
}

function AddNeedForm({ shelterId, missing, itemTypes, onAdd }) {
  const [itemType, setItemType] = useState(missing[0]);
  const [qty, setQty] = useState('10');
  const type = missing.includes(itemType) ? itemType : missing[0];
  const submit = (e) => {
    e.preventDefault();
    onAdd(shelterId, type, Number(qty)).catch(() => {});
  };
  return (
    <form className="need-add" onSubmit={submit}>
      <select aria-label="Item" value={type} onChange={(e) => setItemType(e.target.value)}>
        {missing.map((t) => (
          <option key={t} value={t}>
            {itemTitle(itemTypes, t)}
          </option>
        ))}
      </select>
      <input type="number" min="1" max="10000" aria-label="How many" value={qty} onChange={(e) => setQty(e.target.value)} />
      <button className="small" type="submit">
        Add request
      </button>
    </form>
  );
}
