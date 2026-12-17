/** Where share links lie: a bucket in the object storage, addressed by path (ADR 0026). */
export interface ShareBucket {
  /** e.g. https://sos-at-vie-1.exo.io */
  endpoint: string;
  /** e.g. kanalmax-freigaben */
  bucket: string;
}

/** "https://sos-at-vie-1.exo.io/kanalmax-freigaben" → endpoint and bucket. */
export function shareBucket(url: string): ShareBucket {
  const parsed = new URL(url);
  const bucket = parsed.pathname.replace(/^\/+|\/+$/g, '');
  if (!bucket || bucket.includes('/')) throw new Error('Die Adresse nennt keinen Bucket.');
  return { endpoint: parsed.origin, bucket };
}

/** Key of the page; the videos lie below it, e.g. `s/<token>/1.mp4`. */
export const pageKey = (token: string) => `s/${token}`;
export const videoKey = (token: string, file: string) => `s/${token}/${file}`;

/** Address of the page that goes into mails; nobody can guess the token. */
export const shareUrl = (bucket: ShareBucket, token: string) =>
  `${bucket.endpoint}/${bucket.bucket}/${pageKey(token)}`;

/** Bucket and key; only the worker has the key. */
export interface ShareStorageConfig extends ShareBucket {
  region: string;
  accessKey: string;
  secretKey: string;
}
