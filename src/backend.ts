import type Anthropic from '@anthropic-ai/sdk';
import {
  ask,
  makeClient,
  translateImage,
  type AskOptions,
  type ChatMessage,
  type ClaudeReply,
  type PreparedImage,
} from './claude';
import type { Settings } from './settings';
import { isSttProvider, STT_PROVIDERS, transcribe } from './stt';

/** The two cloud services the app talks to, behind one seam so they can be faked. */
export interface Backend {
  transcribe(wav: Uint8Array<ArrayBuffer>, signal: AbortSignal): Promise<string>;
  /** Reply text is JSON {steps, answer}; see answer.ts. */
  ask(messages: ChatMessage[], opts: AskOptions & { signal: AbortSignal }): Promise<ClaudeReply>;
  translate(image: PreparedImage, onText: (snapshot: string) => void, signal: AbortSignal): Promise<string>;
}

export class MissingKeyError extends Error {}

let cachedClient: { key: string; client: Anthropic } | null = null;
function clientFor(key: string): Anthropic {
  if (!cachedClient || cachedClient.key !== key) cachedClient = { key, client: makeClient(key) };
  return cachedClient.client;
}

export function realBackend(settings: Settings): Backend {
  const claude = () => {
    if (!settings.anthropicKey) throw new MissingKeyError('Add your Claude (Anthropic) API key in Settings on your phone.');
    return clientFor(settings.anthropicKey);
  };
  return {
    async transcribe(wav, signal) {
      const provider = isSttProvider(settings.sttProvider) ? settings.sttProvider : 'groq';
      if (!settings.sttKey) {
        throw new MissingKeyError(`Add your ${STT_PROVIDERS[provider].label} key in Settings on your phone (used for speech-to-text).`);
      }
      const language = settings.sttLanguage.trim().toLowerCase();
      return transcribe(wav, {
        provider,
        apiKey: settings.sttKey,
        model: settings.sttModel,
        language: language && language !== 'auto' ? language : undefined,
        signal,
      });
    },
    async ask(messages, opts) {
      return ask(claude(), settings.model, messages, { ...opts, styleNotes: settings.styleNotes });
    },
    async translate(image, onText, signal) {
      return translateImage(claude(), settings.model, image, onText, signal);
    },
  };
}

// ---- Mock mode (?mock in the URL): canned answers, no network, no keys. ----

// Each hold-to-talk gets the next question, to show brief and detailed answers.
const MOCK_QUESTIONS = [
  'find the derivative of x squared',
  'show me the steps',
  'what is the capital of Japan',
  'graph x squared from minus 3 to 3',
  'integrate x times e to the x',
];
// Shown unasked: a worked problem, the way it goes on paper.
const MOCK_INTEGRAL_STEPS = [
  '∫ x·e^x dx   by parts',
  'u = x,  dv = e^x dx',
  'du = dx,  v = e^x',
  '∫ u dv = uv − ∫ v du',
  '= x·e^x − ∫ e^x dx',
  '∫ e^x dx = e^x',
  '= x·e^x − e^x + C',
];
const MOCK_PARABOLA = {
  kind: 'line',
  title: 'y = x²',
  x_label: 'x',
  y_label: 'y',
  series: [
    {
      label: '',
      points: Array.from({ length: 61 }, (_, i) => {
        const x = Math.round((-3 + i * 0.1) * 100) / 100;
        return [x, Math.round(x * x * 100) / 100];
      }),
    },
  ],
  bars: [],
};
const MOCK_REPLIES: Record<string, { brief: object; detailed: object }> = {
  graph: {
    brief: { wants_steps: false, chart: MOCK_PARABOLA, steps: [], answer: 'parabola, vertex (0, 0), opens up' },
    detailed: {
      wants_steps: true,
      chart: MOCK_PARABOLA,
      steps: ['x² is even: symmetric about the y-axis', 'lowest point at x = 0', 'y = 9 at x = ±3'],
      answer: 'parabola, vertex (0, 0), opens up',
    },
  },
  derivative: {
    brief: { wants_steps: false, steps: [], answer: '2x' },
    detailed: {
      wants_steps: true,
      steps: ['d/dx xⁿ = n·xⁿ⁻¹   power rule', 'n = 2', 'd/dx x² = 2·x²⁻¹', '= 2x'],
      answer: '2x',
    },
  },
  integral: {
    brief: { wants_steps: false, steps: [], answer: 'x·e^x − e^x + C' },
    detailed: { wants_steps: true, steps: MOCK_INTEGRAL_STEPS, answer: 'x·e^x − e^x + C' },
  },
  capital: {
    brief: { wants_steps: false, steps: [], answer: 'Tokyo' },
    detailed: { wants_steps: true, steps: ['Tokyo has been the capital since 1868.'], answer: 'Tokyo' },
  },
};
const MOCK_TRANSLATION = `Ramen Shop Menu
Soy sauce ramen - ¥850
Miso ramen - ¥900
Pork bone (tonkotsu) ramen - ¥950
Gyoza dumplings, 6 pieces - ¥400
Extra noodles - ¥150
Cash only. Buy a ticket at the machine first.`;

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      },
      { once: true },
    );
  });
}

async function fakeStream(text: string, onText: (snapshot: string) => void, signal: AbortSignal): Promise<void> {
  for (let i = 6; i < text.length + 6; i += 6) {
    await delay(30, signal);
    onText(text.slice(0, i));
  }
}

function lastUserText(messages: ChatMessage[]): string {
  const last = messages[messages.length - 1];
  return typeof last?.content === 'string' ? last.content : '';
}

export function mockBackend(): Backend {
  let asked = 0;
  return {
    async transcribe(_wav, signal) {
      await delay(400, signal);
      return MOCK_QUESTIONS[asked++ % MOCK_QUESTIONS.length];
    },
    async ask(messages, opts) {
      const text = lastUserText(messages);
      const topic = /graph|plot|sketch/.test(text)
        ? 'graph'
        : /capital/.test(text)
          ? 'capital'
          : /integra|antiderivative/.test(text)
            ? 'integral'
            : 'derivative';
      // Stand-in for Claude's judgment in "auto": an explicit ask gets steps, and so does
      // a worked problem (the integral), unless the user opted out.
      const steer = /<mode>(\w+)<\/mode>/.exec(text)?.[1] ?? 'auto';
      const asked = /\b(steps?|how'?d you|how did you|unpack|explain|walk me through)\b/i.test(text);
      const worked = topic === 'integral';
      const mode = steer === 'detailed' || (steer === 'auto' && (asked || worked)) ? 'detailed' : 'brief';
      const json = JSON.stringify(MOCK_REPLIES[topic][mode]);
      await delay(opts.effort === 'low' ? 300 : 700, opts.signal); // "thinking"
      await fakeStream(json, opts.onText, opts.signal);
      return { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: json }] } as unknown as ClaudeReply;
    },
    async translate(_image, onText, signal) {
      await delay(300, signal);
      await fakeStream(MOCK_TRANSLATION, onText, signal);
      return MOCK_TRANSLATION;
    },
  };
}
