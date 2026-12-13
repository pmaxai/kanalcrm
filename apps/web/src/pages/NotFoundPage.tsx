import { Link } from 'react-router';

export function NotFoundPage() {
  return (
    <section>
      <h1>Diese Seite gibt es nicht</h1>
      <p>
        <Link to="/">Zur Startseite</Link>
      </p>
    </section>
  );
}
