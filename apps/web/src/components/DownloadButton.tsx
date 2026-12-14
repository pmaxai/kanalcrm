import { useState } from 'react';

/** Loads a file with the sign-in and offers it for saving under a file name. */
export function DownloadButton({
  load,
  fileName,
  label,
  busyLabel,
  failure,
}: {
  load: () => Promise<{ data?: Blob | undefined; response: Response }>;
  fileName: string;
  label: string;
  busyLabel: string;
  failure: string;
}) {
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');

  async function download() {
    setState('loading');
    try {
      const { data, response } = await load();
      if (!response.ok || !data) throw new Error(`Download ${response.status}`);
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
        {state === 'loading' ? busyLabel : label}
      </button>
      {state === 'error' && (
        <p className="notice" role="alert">
          {failure}
        </p>
      )}
    </>
  );
}
