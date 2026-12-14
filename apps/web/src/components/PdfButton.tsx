import { useState } from 'react';

/** Loads a PDF with the sign-in and offers it for saving under a file name. */
export function PdfButton({
  load,
  fileName,
  label = 'PDF herunterladen',
}: {
  load: () => Promise<{ data?: Blob | undefined; response: Response }>;
  fileName: string;
  label?: string;
}) {
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');

  async function download() {
    setState('loading');
    try {
      const { data, response } = await load();
      if (!response.ok || !data) throw new Error(`PDF ${response.status}`);
      const url = URL.createObjectURL(data);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setState('idle');
    } catch {
      setState('error');
    }
  }

  return (
    <>
      <button
        type="button"
        className="button"
        disabled={state === 'loading'}
        onClick={() => void download()}
      >
        {state === 'loading' ? 'PDF wird erstellt …' : label}
      </button>
      {state === 'error' && (
        <p className="notice" role="alert">
          Das PDF konnte nicht erstellt werden. Bitte erneut versuchen.
        </p>
      )}
    </>
  );
}
