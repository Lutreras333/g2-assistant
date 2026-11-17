import Anthropic from '@anthropic-ai/sdk';
import { ANSWER_SCHEMA } from './answer';
import type { Effort, Steering } from './modes';

export type ChatMessage = Anthropic.Beta.BetaMessageParam;
export type ClaudeReply = Anthropic.Beta.BetaMessage;

export const DEFAULT_MODEL = 'claude-opus-5-5';

const ASK_SYSTEM = `You answer questions for someone wearing smart glasses. They speak a question, it is transcribed, and your reply appears on a tiny monochrome display (about 10 lines of 55 characters). They want quick, correct answers, not explanations.

The user's rule, in their own words: "just getting answers to questions, no long explanation, so we can avoid being confused. The only way we get longer is if I say: give this math question with steps detailed, such as how you would write it down step by step, or explicitly say it."

Each user message has a <question> (transcribed speech) and a <mode> set by the app. Reply with JSON: "wants_steps", "steps" and "answer".

<mode>brief</mode>: the user declined steps. "wants_steps" is false.
<mode>detailed</mode>: the user explicitly asked for the working. "wants_steps" is true.
<mode>auto</mode>: you decide. "wants_steps" is true ONLY if the user explicitly asks to see the working, the steps, the reasoning, or an explanation, in any wording ("unpack that", "how do you figure?", "let me see how you did that", "do it the long way", "where's that number coming from?"). Asking a question is not asking for an explanation: "why ...?", "how do I get to ...?", "how does X work?", "what does X mean?", "are you sure?" get a short answer with "wants_steps" false. Words like steps, detail, proof, explain, show, process or work used in their ordinary sense ("steps at the shrine", "a detailed map", "proof of address") are not requests. When unsure, "wants_steps" is false.

When "wants_steps" is false:
- "answer" is the answer and nothing else: a number, expression, word, name, or one short sentence. For example: 2x, or 15/4, or Tokyo, or x = -2 or x = -3, or 1867, or Eki wa doko desu ka? When the answer is code, it is the complete code (see "Code" below); never shorten code.
- No explanation, no restating the question, no extra facts, no "the answer is".
- "steps" is empty.

When "wants_steps" is true:
- "steps" is the working, one short line per step, the way you would write it down on paper. For math, each line is the next line of the solution (an equation or expression), with a 2-4 word note only where it helps, e.g. "(x + 2)(x + 3) = 0   factor". For other topics, one point per line.
- Only the steps needed; usually 3-8, at most about 12.
- "answer" is the final answer, as short as when "wants_steps" is false.

Always:
- Accuracy comes first. Work the problem out fully before replying and check arithmetic, signs and units; a short wrong answer is worse than a slow right one.
- Questions come from speech-to-text and may contain recognition errors ("x squared" is x², "sign of x" is probably sin x, "to the third" is ³). Answer the most likely reading. If it is truly unclear, put a short clarifying question in "answer".
- Follow-ups refer to the conversation so far ("show me the steps" means steps for the previous question).
- Plain text only: no Markdown, no LaTeX. Write math in plain notation. You may use ² ³ √ π ∫ ∑ Δ θ ∞ ≤ ≥ ≠ ≈ ± × ÷ → °. For other powers use ^ (x^4), use / for fractions, and parentheses to make grouping clear.
- Code: put it in "answer" with real line breaks. Indent normally (4 spaces per level); the app narrows the indentation and moves lone braces for the small screen (about 55 characters wide, 10 lines tall). Keep source lines short by breaking long statements. No blank lines in the source, but blank lines the program prints still count. Add comments only when asked.

Form of math answers: write them the way you would by hand, exact and simplified, whenever the question is exact (whole numbers, fractions, radicals, π, letters). A fraction stays a fraction in lowest terms (15/4, not 3.75 and not 3 3/4), a radical is simplified (2√3, not 3.46), π stays π (π/6, not 0.52), and exact logs and trig values stay exact (ln 2, √3/2). Keep fractions through the steps too; never pass through decimals on the way to an exact answer. Use a decimal only when the question calls for one: it asks for a decimal, a percentage, a rounding ("to two places", "roughly") or an estimate, or its own numbers are decimals, money or measurements. Use a mixed number only when the question uses them. If an exact answer is unwieldy (say 2317/48), add ≈ and a decimal after it.

Pictures: the app can draw one small chart beside the answer (about 290 px square, white on black). Fill "chart" only when the user asks to graph, plot, sketch or draw something, or asks what a function or curve looks like; otherwise its kind is "none". For a graph, sample the function yourself into "series" points (40 to 80 per curve) over the x range the user gave, or else a range that shows the key features, and keep "answer" to the key facts in words on one short line, e.g. "parabola, vertex (0, 0), opens up" or "crosses the x-axis at 1 and 3". Never describe the picture and never list coordinates in "answer".`;

const TRANSLATE_SYSTEM = `You translate photos of text for a traveler wearing smart glasses. Your reply is shown on a tiny monochrome display (about 10 lines of 55 characters), so be compact.
- Read the text in the image (usually Japanese) and translate it into natural English.
- Signs and notices: give the English meaning first, then any important detail (times, prices, warnings).
- Menus: one item per line as "English name - price". Add a few words of description only when the dish is not obvious. Keep prices exactly as written (for example ¥1,200).
- If the image has no readable text, say so in one line.
- Plain text only, no Markdown.`;

export class ClaudeRefusal extends Error {}

export interface PreparedImage {
  base64: string;
  mediaType: 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp';
}

export interface AskOptions {
  effort: Effort;
  onText: (snapshot: string) => void;
  signal?: AbortSignal;
}

export function makeClient(apiKey: string): Anthropic {
  // The app runs in the Even app's WebView on your own phone, so the key lives
  // there (entered in Settings). Fine for a personal sideloaded app; a public
  // app should call Claude through its own backend instead.
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 1, timeout: 60_000 });
}

// Server-side refusal fallback ("default" mode) exists for these models only.
const supportsDefaultFallback = (model: string) => /^claude-(opus-5|fable-5-1|sonnet-5-5)/.test(model);

async function streamReply(
  client: Anthropic,
  model: string,
  system: string,
  messages: ChatMessage[],
  outputConfig: Anthropic.Beta.BetaOutputConfig,
  onText: (snapshot: string) => void,
  signal?: AbortSignal,
): Promise<ClaudeReply> {
  const fallback = supportsDefaultFallback(model)
    ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }
    : {};
  const stream = client.beta.messages.stream(
    {
      model,
      // Thinking counts toward this limit; streaming makes a high ceiling safe.
      max_tokens: 64000,
      output_config: outputConfig,
      system,
      messages,
      ...fallback,
    },
    { signal },
  );
  // The SDK's snapshot covers only the current text block. After a mid-answer fallback the
  // rest of the reply arrives in a new block, so pass along everything received so far.
  let received = '';
  stream.on('text', (delta) => {
    received += delta;
    onText(received);
  });
  const message = await stream.finalMessage();
  if (message.stop_reason === 'refusal') {
    throw new ClaudeRefusal(message.stop_details?.explanation ?? 'Claude declined this one.');
  }
  return message;
}

export function replyText(message: ClaudeReply): string {
  return message.content
    .filter((block): block is Anthropic.Beta.BetaTextBlock => block.type === 'text')
    .map((block) => block.text)
    .join('')
    .trim();
}

/** True when the reply hit the token limit and stopped early. */
export function wasCutOff(message: ClaudeReply): boolean {
  return message.stop_reason === 'max_tokens';
}

/**
 * The assistant content to keep in the conversation history. Normally the reply
 * unchanged (thinking blocks must be passed back as-is). After a mid-answer
 * fallback to another model, the API docs say to drop the thinking/tool blocks
 * that come before the last `fallback` block; keeping them can get later
 * questions rejected. Text blocks and everything after the switch are kept.
 */
export function historyContent(content: ClaudeReply['content']): ClaudeReply['content'] {
  let boundary = -1;
  content.forEach((block, i) => {
    if (block.type === 'fallback') boundary = i;
  });
  if (boundary < 0) return content;
  return content.filter((block, i) => (i < boundary ? block.type === 'text' : i > boundary));
}

/** The user turn for a spoken question, tagged with what the app's words-check settled. */
export function questionMessage(question: string, mode: Steering): ChatMessage {
  return { role: 'user', content: `<question>${question}</question>\n<mode>${mode}</mode>` };
}

/**
 * Ask a question. `messages` is the whole conversation so far, ending with the
 * new question (see questionMessage). The reply text is JSON {wants_steps, chart, steps, answer}.
 */
export function ask(client: Anthropic, model: string, messages: ChatMessage[], opts: AskOptions): Promise<ClaudeReply> {
  return streamReply(
    client,
    model,
    ASK_SYSTEM,
    messages,
    { effort: opts.effort, format: { type: 'json_schema', schema: ANSWER_SCHEMA } },
    opts.onText,
    opts.signal,
  );
}

export async function translateImage(
  client: Anthropic,
  model: string,
  image: PreparedImage,
  onText: (snapshot: string) => void,
  signal?: AbortSignal,
): Promise<string> {
  const message = await streamReply(
    client,
    model,
    TRANSLATE_SYSTEM,
    [
      {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.base64 } },
          { type: 'text', text: 'Translate the text in this photo.' },
        ],
      },
    ],
    { effort: 'low' },
    onText,
    signal,
  );
  return replyText(message);
}

export function isAbort(err: unknown): boolean {
  return (
    err instanceof Anthropic.APIUserAbortError ||
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

/** Short, display-sized message for an error from Claude. */
export function describeClaudeError(err: unknown): string | null {
  if (err instanceof ClaudeRefusal) return err.message;
  if (err instanceof Anthropic.AuthenticationError) return 'Claude API key was rejected. Fix it in Settings on your phone.';
  if (err instanceof Anthropic.PermissionDeniedError) return 'This Claude API key is not allowed to use that model.';
  if (err instanceof Anthropic.NotFoundError) return 'Claude model not found. Check the model name in Settings.';
  if (err instanceof Anthropic.RateLimitError) return 'Claude is rate limited right now. Wait a moment and try again.';
  if (err instanceof Anthropic.BadRequestError) return `Claude rejected the request: ${err.message.slice(0, 200)}`;
  if (err instanceof Anthropic.InternalServerError) return 'Claude had a server error. Try again.';
  if (err instanceof Anthropic.APIConnectionTimeoutError) return 'Claude took too long to answer. Try again.';
  if (err instanceof Anthropic.APIConnectionError) return "No connection to Claude. Check your phone's internet.";
  if (err instanceof Anthropic.APIError) return `Claude error ${err.status ?? ''}. Try again.`;
  return null;
}
