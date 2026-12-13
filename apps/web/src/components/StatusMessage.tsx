import type { ReactNode } from 'react';

interface StatusMessageProps {
  title: string;
  role?: 'status' | 'alert';
  children?: ReactNode;
}

/** Ganzseitige Meldung, solange die eigentliche Oberfläche nicht angezeigt werden kann. */
export function StatusMessage({ title, role = 'status', children }: StatusMessageProps) {
  return (
    <main className="status-message" role={role}>
      <h1>{title}</h1>
      {children}
    </main>
  );
}
