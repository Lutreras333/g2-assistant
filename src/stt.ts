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

// No vocabulary prompt is sent: when Whisper hears silence or noise it tends to
// echo the prompt back as the "transcription", which showed up on the glasses as
// words the user never said. Pinning the language stops it guessing one from noise.

export class SttError extends Error {}

export async function transcribe(
  wav: Uint8Array<ArrayBuffer>,
  opts: { provider: SttProvider; apiKey: string; model?: string; language?: string; signal?: AbortSignal },
): Promise<string> {
  const provider = STT_PROVIDERS[opts.provider];
  const form = new FormData();
  form.append('file', new Blob([wav], { type: 'audio/wav' }), 'question.wav');
  form.append('model', opts.model || provider.defaultModel);
  if (opts.language) form.append('language', opts.language);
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
