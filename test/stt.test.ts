import { afterEach, describe, expect, it, vi } from 'vitest';
import { SttError, transcribe } from '../src/stt';
import { pcmToWav } from '../src/wav';

const wav = pcmToWav([new Uint8Array(3200)]);

function mockFetch(status: number, body: unknown) {
  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

describe('transcribe', () => {
  it('sends the glasses audio to Groq with its default Whisper model', async () => {
    const fetchMock = mockFetch(200, { text: '  find the derivative of x squared ' });
    const text = await transcribe(wav, { provider: 'groq', apiKey: 'gsk_test' });

    expect(text).toBe('find the derivative of x squared');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.groq.com/openai/v1/audio/transcriptions');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer gsk_test');
    const form = init.body as FormData;
    expect(form.get('model')).toBe('whisper-large-v3-turbo');
    expect((form.get('file') as File).type).toBe('audio/wav');
    expect(form.get('prompt')).toBeNull(); // Whisper echoes prompts back when it hears silence
    expect(form.get('language')).toBeNull();
  });

  it('pins the spoken language when one is set', async () => {
    const fetchMock = mockFetch(200, { text: 'hola' });
    await transcribe(wav, { provider: 'groq', apiKey: 'k', language: 'es' });
    expect((fetchMock.mock.calls[0][1].body as FormData).get('language')).toBe('es');
  });

  it('uses OpenAI and a custom model when chosen', async () => {
    const fetchMock = mockFetch(200, { text: 'hi' });
    await transcribe(wav, { provider: 'openai', apiKey: 'sk-test', model: 'gpt-4o-transcribe' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/audio/transcriptions');
    expect((init.body as FormData).get('model')).toBe('gpt-4o-transcribe');
  });

  it('explains a rejected key and a rate limit in plain words', async () => {
    mockFetch(401, { error: { message: 'Invalid API Key' } });
    await expect(transcribe(wav, { provider: 'groq', apiKey: 'bad' })).rejects.toThrow(
      new SttError('Groq (free tier) key was rejected. Fix it in Settings on your phone.'),
    );
    mockFetch(429, 'slow down');
    await expect(transcribe(wav, { provider: 'groq', apiKey: 'k' })).rejects.toThrow(/limit reached/);
  });
});
