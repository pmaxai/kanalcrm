import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { Readable } from 'node:stream';
import type { ShareStorageConfig } from './bucket.js';

/** What the worker needs from the object storage. */
export interface ShareStorage {
  /** Stores an object anyone with its address can read; the bucket itself stays unlisted. */
  put(key: string, body: Readable | Buffer, contentType: string, size: number): Promise<void>;
  remove(keys: string[]): Promise<void>;
}

/** S3 interface of the object storage at Exoscale; the keys only the worker has. */
export function s3Storage(config: ShareStorageConfig): ShareStorage {
  const client = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: true,
    credentials: { accessKeyId: config.accessKey, secretAccessKey: config.secretKey },
    // Object stores other than AWS do not all take the newer checksums with streamed bodies.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
  return {
    async put(key, body, contentType, size) {
      await client.send(
        new PutObjectCommand({
          Bucket: config.bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
          ContentLength: size,
          ACL: 'public-read',
          CacheControl: 'private, max-age=3600',
        }),
      );
    },
    async remove(keys) {
      // One by one: few objects per link, and no checksum a store other than AWS might not know.
      for (const key of keys) {
        await client.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: key }));
      }
    },
  };
}
