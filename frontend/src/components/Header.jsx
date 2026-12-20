import { useEffect, useState } from 'react';

export default function Header({ me, setMe, nameRef, stats, backend, lastOk, failed, now, onRace, onReset }) {
  const [draft, setDraft] = useState(me);
  useEffect(() => setDraft(me), [me]);
  const commit = () => setMe(draft.trim());

  const age = lastOk ? Math.round((now - lastOk) / 1000) : null;
  const stale = failed || age === null || age > 10;
  const where = backend?.store === 'dynamodb' ? `Live on AWS${backend.region ? ` (${backend.region})` : ''}` : 'Live on local server';
  const sync = age === null ? 'Connecting' : stale ? `Offline, last update ${age}s ago` : where;

  return (
    <header className="bar">
      <div className="brand">
        <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
          <path d="M6 4h14l8 8v16H6z" />
          <circle cx="19" cy="11" r="2.5" />
        </svg>
        <h1>Blanket Run</h1>
      </div>
      <label className="who">
        <span>Dispatching as</span>
        <input
          ref={nameRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          autoComplete="name"
          placeholder="Your name"
          maxLength={40}
        />
      </label>
      {stats && (
        <p className="stats">
          <span>
            <b>{stats.delivered}</b> items delivered
          </span>
          <span>
            <b>{stats.onRoad}</b> {stats.onRoad === 1 ? 'run' : 'runs'} out
          </span>
        </p>
      )}
      <div className="bar-tools">
        <span className={`sync${stale ? ' stale' : ''}`} role="status" aria-live="polite">
          {sync}
        </span>
        <button className="ghost" type="button" onClick={onRace} title="Fire two claims for the same bundle at the same instant">
          Test a double claim
        </button>
        <button className="ghost" type="button" onClick={onReset}>
          Reset sample data
        </button>
      </div>
    </header>
  );
}
