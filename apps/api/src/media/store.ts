import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, type ReadStream } from 'node:fs';
import { chmod, mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/** Where the API keeps originals unless MEDIA_DIR says otherwise; a volume of its own. */
export const DEFAULT_MEDIA_DIR = '/data/media';

export const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

/** File of an original; the id is a UUID, so it cannot leave the directory. */
const fileOf = (dir: string, id: string) => join(dir, id);

/**
 * Stores an original once: written to a temporary file, synced, made read-only and only then moved
 * into place, so a file under its id is always complete. An existing original is never replaced.
 */
export async function storeOriginal(dir: string, id: string, data: Uint8Array): Promise<void> {
  await mkdir(dir, { recursive: true });
  const target = fileOf(dir, id);
  if (await exists(target)) return;
  const temporary = join(dir, `.${id}.${randomUUID()}.tmp`);
  const handle = await open(temporary, 'wx', 0o600);
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await chmod(temporary, 0o440);
    await rename(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

class TooLarge extends Error {}

/**
 * Stores an original as it arrives, for videos of up to 2 GB: written to a temporary file while
 * the checksum is made, and only moved into place when size and SHA-256 match the registration.
 * More bytes than registered stop the transfer at once. Nothing is kept otherwise.
 */
export async function storeOriginalFrom(
  dir: string,
  id: string,
  source: Readable,
  expected: { sizeBytes: number; sha256: string },
): Promise<'stored' | 'exists' | 'too-large' | 'mismatch'> {
  await mkdir(dir, { recursive: true });
  const target = fileOf(dir, id);
  if (await exists(target)) return 'exists';
  const temporary = join(dir, `.${id}.${randomUUID()}.tmp`);
  const hash = createHash('sha256');
  let size = 0;
  const check = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      size += chunk.length;
      if (size > expected.sizeBytes) {
        callback(new TooLarge());
        return;
      }
      hash.update(chunk);
      callback(null, chunk);
    },
  });
  try {
    await pipeline(source, check, createWriteStream(temporary, { flags: 'wx', mode: 0o600 }));
    if (size !== expected.sizeBytes || hash.digest('hex') !== expected.sha256) {
      await rm(temporary, { force: true });
      return 'mismatch';
    }
    const handle = await open(temporary, 'r');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (await exists(target)) {
      await rm(temporary, { force: true });
      return 'exists';
    }
    await chmod(temporary, 0o440);
    await rename(temporary, target);
    return 'stored';
  } catch (error) {
    await rm(temporary, { force: true });
    if (error instanceof TooLarge) return 'too-large';
    throw error;
  }
}

/** The original as a stream, whole or a range of bytes; `undefined` if it is not there. */
export async function openOriginal(
  dir: string,
  id: string,
): Promise<
  { size: number; read: (range?: { start: number; end: number }) => ReadStream } | undefined
> {
  const file = fileOf(dir, id);
  try {
    const { size } = await stat(file);
    return { size, read: (range) => createReadStream(file, range) };
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') return undefined;
    throw error;
  }
}

export async function readOriginal(dir: string, id: string): Promise<Buffer | undefined> {
  try {
    return await readFile(fileOf(dir, id));
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') return undefined;
    throw error;
  }
}

/** Previews are derived from the originals and live apart from them, in a folder of their own. */
const previewOf = (dir: string, id: string) => join(dir, 'previews', `${id}.jpg`);

/** Stores or replaces a preview, written to a temporary file first so it is never half there. */
export async function storePreview(dir: string, id: string, data: Uint8Array): Promise<void> {
  const target = previewOf(dir, id);
  await mkdir(dirname(target), { recursive: true });
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, data, { mode: 0o640 });
    await rename(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

export async function readPreview(dir: string, id: string): Promise<Buffer | undefined> {
  try {
    return await readFile(previewOf(dir, id));
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') return undefined;
    throw error;
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}
