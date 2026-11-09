// Speech-to-text: turns the glasses-mic recording into text. Claude has no audio
// input, so this step needs a speech-to-text service. Groq (free tier, runs
// OpenAI's open Whisper model) and OpenAI both use the same request format.

export type SttProvider = 'groq' | 'openai';

export const STT_PROVIDERS: Record<SttProvider, { label: string; url: string; defaultModel: string; keyHint: string }> = {
  groq: {
    label: 'Groq (free tier)',
    url: 'https://api.groq.com/openai/v1/audio/transcriptions',
    defaultModel: 'whisper-large-v3-turbo',
    keyHint: 'console.groq.com',
  },
  openai: {
    label: 'OpenAI',
    url: 'https://api.openai.com/v1/audio/transcriptions',
    defaultModel: 'gpt-4o-mini-transcribe',
    keyHint: 'platform.openai.com',
  },
};

export const isSttProvider = (value: string): value is SttProvider => value in STT_PROVIDERS;

// Nudges recognition toward how questions are spoken aloud.
const VOCABULARY_HINT =
  'Questions about math, science, history, coding and travel in Japan. ' +
  'Math is spoken aloud, like "x squared", "the derivative of", "the integral from 0 to 1", "sine of x".';

export class SttError extends Error {}

export async function transcribe(
  wav: Uint8Array<ArrayBuffer>,
  opts: { provider: SttProvider; apiKey: string; model?: string; signal?: AbortSignal },
): Promise<string> {
  const provider = STT_PROVIDERS[opts.provider];
  const form = new FormData();
  form.append('file', new Blob([wav], { type: 'audio/wav' }), 'question.wav');
  form.append('model', opts.model || provider.defaultModel);
  form.append('prompt', VOCABULARY_HINT);
  form.append('response_format', 'json');

  let response: Response;
  try {
    response = await fetch(provider.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${opts.apiKey}` },
      body: form,
      signal: opts.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new SttError("No connection to speech-to-text. Check your phone's internet.");
  }

  if (response.status === 401) throw new SttError(`${provider.label} key was rejected. Fix it in Settings on your phone.`);
  if (response.status === 429) throw new SttError('Speech-to-text limit reached. Wait a minute and try again.');
  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 160);
    throw new SttError(`Speech-to-text failed (${response.status}). ${detail}`);
  }
  const data = (await response.json()) as { text?: string };
  return (data.text ?? '').trim();
}
