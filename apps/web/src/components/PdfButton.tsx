import { DownloadButton } from './DownloadButton';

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
  return (
    <DownloadButton
      load={load}
      fileName={fileName}
      label={label}
      busyLabel="PDF wird erstellt …"
      failure="Das PDF konnte nicht erstellt werden. Bitte erneut versuchen."
    />
  );
}
