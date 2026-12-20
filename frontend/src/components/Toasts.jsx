export default function Toasts({ toasts, lifted }) {
  return (
    <div className={`toasts${lifted ? ' lifted' : ''}`} aria-live="assertive">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          <b>{t.title}</b>
          {t.body && <span>{t.body}</span>}
        </div>
      ))}
    </div>
  );
}
