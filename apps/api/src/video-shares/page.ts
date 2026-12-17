/** What the page of a share link shows, copied when the link is made; no data of customers. */
export interface ShareContent {
  seller: { name: string; phone?: string; email?: string };
  jobNumber: string;
  /** Day of the visit, "2026-12-14" */
  visitDay: string;
  /** Last day the link holds, "2027-01-13" */
  lastDay: string;
  videos: ShareVideo[];
}

export interface ShareVideo {
  mediaId: string;
  phase: 'before' | 'after';
  /** Name of the copy next to the page, e.g. "1.mp4" */
  file: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  recordedAt?: string;
  durationSeconds?: number;
}

const escape = (text: string) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

const date = (day: string) => {
  const [year, month, dayOfMonth] = day.split('-');
  return `${dayOfMonth}.${month}.${year}`;
};

const viennaTime = new Intl.DateTimeFormat('de-AT', {
  timeZone: 'Europe/Vienna',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function duration(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

const megabytes = (bytes: number) =>
  `${(bytes / 1_000_000).toLocaleString('de-AT', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`;

/**
 * The page of a share link: plain HTML without scripts or outside resources, so it works from the
 * object storage as it is. The videos lie next to it under the same token.
 */
export function sharePage(content: ShareContent, token: string): string {
  const phases = [
    ['before', 'Vorher'],
    ['after', 'Nachher'],
  ] as const;
  const sections = phases
    .map(([phase, label]) => {
      const videos = content.videos.filter((video) => video.phase === phase);
      if (videos.length === 0) return '';
      const items = videos
        .map((video) => {
          const src = `${token}/${video.file}`;
          const facts = [
            video.recordedAt && `aufgenommen ${viennaTime.format(new Date(video.recordedAt))}`,
            video.durationSeconds !== undefined && `Länge ${duration(video.durationSeconds)}`,
            megabytes(video.sizeBytes),
          ].filter(Boolean);
          return `<li>
<video controls preload="metadata" src="${escape(src)}"></video>
<p>${escape(facts.join(' · '))} · <a href="${escape(src)}" download>Herunterladen</a></p>
<p class="sum">Prüfsumme (SHA-256): ${escape(video.sha256)}</p>
</li>`;
        })
        .join('\n');
      return `<h2>${label}</h2>\n<ul>\n${items}\n</ul>`;
    })
    .join('\n');
  const contact = [content.seller.phone && `Tel. ${content.seller.phone}`, content.seller.email]
    .filter(Boolean)
    .join(' · ');
  return `<!DOCTYPE html>
<html lang="de-AT">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>Videos zu Auftrag ${escape(content.jobNumber)}</title>
<style>
body { font-family: system-ui, sans-serif; max-width: 48rem; margin: 2rem auto; padding: 0 1rem; color: #222; }
ul { list-style: none; padding: 0; }
li { margin-bottom: 2rem; }
video { width: 100%; background: #000; border-radius: 4px; }
.sum, footer { color: #555; font-size: 0.85rem; word-break: break-all; }
</style>
</head>
<body>
<h1>Videos der Kanalkamera</h1>
<p>${escape(content.seller.name)} · Auftrag ${escape(content.jobNumber)} · Einsatz am ${date(content.visitDay)}</p>
<p>Dieser Link gilt bis ${date(content.lastDay)}. Die Videos sind unveränderte Kopien der Originale; die Prüfsumme gehört zum Original.</p>
${sections}
<footer>${escape(content.seller.name)}${contact ? ` · ${escape(contact)}` : ''}</footer>
</body>
</html>
`;
}
