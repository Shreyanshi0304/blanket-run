export default function ActivityLog({ events }) {
  if (!events.length) return <p className="empty">Nothing has happened yet tonight.</p>;
  return (
    <ol className="log">
      {events.map((e) => (
        <li key={`${e.at}-${e.message}`} className={e.kind}>
          <time dateTime={e.at}>{new Date(e.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
          <span>{e.message}</span>
        </li>
      ))}
    </ol>
  );
}
