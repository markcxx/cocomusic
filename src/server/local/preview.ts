import { open } from 'node:fs/promises';
import { parseFile } from 'music-metadata';
import type { SongSource } from '../music/types';

/** Some Kugou CBR previews keep an Info frame describing the full recording.
 * Only discard that stale marker at the MPEG-1 Layer III metadata position.
 * No audio frames are cut, and the staged file is parsed again before use. */
async function discardStaleInfo(file: string, bytes: number) {
  const handle = await open(file, 'r+');
  try {
    const data = Buffer.alloc(56);
    if ((await handle.read(data, 0, 10, 0)).bytesRead !== 10) return false;
    let start = 0;
    if (data.toString('ascii', 0, 3) === 'ID3') {
      if (data.subarray(6, 10).some(byte => byte > 127)) return false;
      const id3Size = data.subarray(6, 10).reduce((size, byte) => size * 128 + byte, 0);
      start = 10 + id3Size + (data[3] === 4 && (data[5] & 16) ? 10 : 0);
    }
    if ((await handle.read(data, 0, data.length, start)).bytesRead !== data.length) return false;
    if (data[0] !== 0xff || (data[1] & 0xfe) !== 0xfa) return false;
    const crc = data[1] & 1 ? 0 : 2;
    const sideInfo = data[3] >> 6 === 3 ? 17 : 32;
    const at = 4 + crc + sideInfo;
    if (data.toString('ascii', at, at + 4) !== 'Info' || (data.readUInt32BE(at + 4) & 3) !== 3) return false;
    if (data.readUInt32BE(at + 12) <= bytes) return false;
    await handle.write(Buffer.alloc(4), 0, 4, start + at);
    return true;
  } finally {
    await handle.close();
  }
}

const inspect = (file: string) => parseFile(file, { duration: true, skipCovers: true }).then(meta => meta.format, () => undefined);

export async function validatePreviewFile(file: string, source: SongSource, bytes: number) {
  if (!source.trial) return;
  const seconds = source.trial.end - source.trial.start;
  const invalid = () => new Error('无法确认音频与平台标记的试听片段一致');
  if (source.trialBytes !== undefined && source.trialBytes !== bytes) throw invalid();
  let format = await inspect(file);
  if (format?.duration && format.duration > seconds + 1 && source.trialBytes === bytes &&
      format.codec === 'MPEG 1 Layer 3' && format.codecProfile === 'CBR' && format.bitrate &&
      Math.abs(bytes * 8 / format.bitrate - seconds) <= 1 && await discardStaleInfo(file, bytes)) {
    format = await inspect(file);
  }
  if (!format?.duration || format.duration > seconds + 1) throw invalid();
}
