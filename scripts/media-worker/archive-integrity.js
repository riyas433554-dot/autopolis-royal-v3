import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';

export function computeFileMd5(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash('md5');
    const stream = createReadStream(file);
    stream.on('data', chunk => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => {
      const digest = hash.digest();
      resolve({ contentMd5: digest.toString('base64'), hex: digest.toString('hex') });
    });
  });
}
