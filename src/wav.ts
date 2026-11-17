// The glasses mic delivers 16 kHz, signed 16-bit little-endian mono PCM in
// ~100 ms frames. Speech-to-text APIs want a file, so wrap it in a WAV header.
export const SAMPLE_RATE = 16000;

export function pcmToWav(chunks: readonly Uint8Array[], sampleRate = SAMPLE_RATE): Uint8Array<ArrayBuffer> {
  const dataLength = chunks.reduce((total, chunk) => total + chunk.length, 0);
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  const channels = 1;
  const bytesPerSample = 2;

  ascii(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * bytesPerSample, true); // byte rate
  view.setUint16(32, channels * bytesPerSample, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  ascii(36, 'data');
  view.setUint32(40, dataLength, true);

  let offset = 44;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

/** Loudness of 16-bit PCM: RMS as a fraction of full scale (0 silent .. 1 clipping). */
export function pcmLevel(chunks: readonly Uint8Array[]): number {
  let sum = 0;
  let count = 0;
  for (const chunk of chunks) {
    const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength - (chunk.byteLength % 2));
    for (let i = 0; i < view.byteLength; i += 2) {
      const sample = view.getInt16(i, true) / 32768;
      sum += sample * sample;
      count++;
    }
  }
  return count ? Math.sqrt(sum / count) : 0;
}

export function pcmDurationMs(byteLength: number, sampleRate = SAMPLE_RATE): number {
  return (byteLength / 2 / sampleRate) * 1000;
}
