import { describe, expect, it } from 'vitest';
import { pcmDurationMs, pcmToWav } from '../src/wav';

describe('pcmToWav', () => {
  it('writes a 16 kHz mono 16-bit WAV header followed by the samples', () => {
    const wav = pcmToWav([new Uint8Array([1, 2, 3, 4]), new Uint8Array([5, 6])]);
    const view = new DataView(wav.buffer);
    const ascii = (offset: number) => String.fromCharCode(...wav.slice(offset, offset + 4));

    expect(wav.length).toBe(44 + 6);
    expect(ascii(0)).toBe('RIFF');
    expect(view.getUint32(4, true)).toBe(36 + 6);
    expect(ascii(8)).toBe('WAVE');
    expect(ascii(12)).toBe('fmt ');
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(16000);
    expect(view.getUint32(28, true)).toBe(32000);
    expect(view.getUint16(32, true)).toBe(2);
    expect(view.getUint16(34, true)).toBe(16);
    expect(ascii(36)).toBe('data');
    expect(view.getUint32(40, true)).toBe(6);
    expect([...wav.slice(44)]).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe('pcmDurationMs', () => {
  it('converts 16-bit 16 kHz byte counts to milliseconds', () => {
    expect(pcmDurationMs(3200)).toBe(100); // one simulator frame
    expect(pcmDurationMs(32000)).toBe(1000);
  });
});
