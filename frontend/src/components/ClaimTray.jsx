import { itemWord, qtyText, sumByType } from '../lib.js';

export default function ClaimTray({ data, bundles, options, value, onChange, onClear, onClaim }) {
  const byType = sumByType(bundles);
  const canClaim = Boolean(value);
  const describe = (o) => {
    const room = Object.keys(byType)
      .map((t) => `${Math.max(0, o.shelter.needs.find((n) => n.itemType === t)?.open ?? 0)} ${itemWord(data.itemTypes, t)}`)
      .join(', ');
    return `${o.shelter.name}, ${o.dist.toFixed(1)} km. ${o.fits ? 'Needs' : 'Only needs'} ${room}`;
  };
  return (
    <form
      className="tray"
      onSubmit={(e) => {
        e.preventDefault();
        onClaim();
      }}
    >
      <div className="tray-load">
        <strong>
          {bundles.length} bundle{bundles.length > 1 ? 's' : ''}:
        </strong>{' '}
        <span>{qtyText(data.itemTypes, byType)}</span>
      </div>
      <label className="tray-dest">
        <span>Deliver to</span>
        <select value={value} onChange={(e) => onChange(e.target.value)} required>
          {!canClaim && <option value="">No shelter needs all of this</option>}
          {options.map((o) => (
            <option key={o.shelter.id} value={o.shelter.id} disabled={!o.fits}>
              {describe(o)}
            </option>
          ))}
        </select>
      </label>
      <div className="tray-actions">
        <button type="button" className="ghost" onClick={onClear}>
          Clear
        </button>
        <button type="submit" className="primary" disabled={!canClaim}>
          Claim run
        </button>
      </div>
    </form>
  );
}
