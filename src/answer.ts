// Claude replies to questions as JSON: {"wants_steps": bool, "chart": {...}, "steps": [...], "answer": "..."}.
// Keeping the answer in its own field lets the app show exactly the answer, and
// show steps only when they were asked for.
import { asChart, type Chart } from './chart';
import { compactCode } from './display';
import type { AnswerMode, Steering } from './modes';

export interface Answer {
  /** Claude's judgment: did the user explicitly ask for the working? */
  wantsSteps: boolean;
  steps: string[];
  answer: string;
  /** A picture to draw beside the answer, when one was asked for. */
  chart: Chart | null;
}

export const ANSWER_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    wants_steps: {
      type: 'boolean',
      description:
        'True only if the user explicitly asked to see the working, steps, reasoning or an explanation. False for plain questions and when unsure.',
    },
    chart: {
      type: 'object',
      description:
        'A small picture drawn beside the answer. kind is "none" for almost every question. Use "line" only when the user asks to graph, plot, sketch or draw a function or data, or asks what a function or curve looks like. Use "bar" when they ask to compare a few named amounts visually. When kind is "none", leave every other field empty.',
      properties: {
        kind: { type: 'string', enum: ['none', 'line', 'bar'] },
        title: {
          type: 'string',
          description: 'At most 24 characters, e.g. "y = x²" or "Population". Empty when kind is none.',
        },
        x_label: { type: 'string', description: 'Axis name of at most 8 characters ("x", "t (s)"), or empty.' },
        y_label: { type: 'string', description: 'Axis name of at most 8 characters ("y", "¥"), or empty.' },
        series: {
          type: 'array',
          description:
            'For kind "line": one entry per curve, at most 3. points are [x, y] pairs, 40 to 80 per curve, evenly spaced over the x range the user gave, or else over a range that shows the key features (intercepts, turning points). Where the function is undefined or jumps (1/x at 0, tan x), end the curve and put the next branch in another entry, so nothing is drawn across the gap. Empty when kind is not "line".',
          items: {
            type: 'object',
            properties: {
              label: { type: 'string', description: 'Short name, used to tell several curves apart; empty for one curve.' },
              points: { type: 'array', items: { type: 'array', items: { type: 'number' } } },
            },
            required: ['label', 'points'],
            additionalProperties: false,
          },
        },
        bars: {
          type: 'array',
          description: 'For kind "bar": 2 to 8 entries in the order to show. Empty when kind is not "bar".',
          items: {
            type: 'object',
            properties: {
              label: { type: 'string', description: 'Short name under the bar, at most 10 characters.' },
              value: { type: 'number' },
            },
            required: ['label', 'value'],
            additionalProperties: false,
          },
        },
      },
      required: ['kind', 'title', 'x_label', 'y_label', 'series', 'bars'],
      additionalProperties: false,
    },
    steps: {
      type: 'array',
      items: { type: 'string' },
      description:
        'Empty unless wants_steps is true. Then: the working, one short line per step, written the way you would write it down on paper.',
    },
    answer: {
      type: 'string',
      description:
        'The final answer only, with no explanation. As short as possible, except code: when the answer is code, the complete code (never shortened).',
    },
  },
  required: ['wants_steps', 'chart', 'steps', 'answer'],
  additionalProperties: false,
};

function asAnswer(value: unknown): Answer | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const steps = Array.isArray(record.steps) ? record.steps.filter((s): s is string => typeof s === 'string') : [];
  const answer = typeof record.answer === 'string' ? record.answer : '';
  return { wantsSteps: record.wants_steps === true, steps, answer, chart: asChart(record.chart) };
}

/**
 * Parse a finished reply. Raw JSON never reaches the display: an empty reply
 * parses to an empty answer, and a reply cut off mid-JSON keeps whatever had
 * arrived. Text that isn't JSON at all (a plain-text message from a fallback
 * model, say) is treated as the answer.
 */
export function parseAnswer(text: string): Answer {
  const trimmed = text.trim();
  try {
    const parsed = asAnswer(JSON.parse(trimmed));
    if (parsed) return parsed;
  } catch {
    if (trimmed.startsWith('{')) return parsePartialAnswer(trimmed) ?? { wantsSteps: false, steps: [], answer: '', chart: null };
  }
  return { wantsSteps: false, steps: [], answer: trimmed.startsWith('{') ? '' : trimmed, chart: null };
}

// Close whatever strings/arrays/objects are still open in a JSON prefix.
function closePartialJson(prefix: string): string {
  let inString = false;
  let escaped = false;
  const closers: string[] = [];
  for (const ch of prefix) {
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') closers.push('}');
    else if (ch === '[') closers.push(']');
    else if (ch === '}' || ch === ']') closers.pop();
  }
  let out = prefix;
  if (inString) {
    if (escaped) out = out.slice(0, -1); // drop a dangling backslash
    out = out.replace(/\\u[0-9a-fA-F]{0,3}$/, ''); // and a half-written \u escape
    out += '"';
  }
  out = out.replace(/,\s*$/, '');
  if (/:\s*$/.test(out)) out += 'null';
  // A literal cut off mid-word ("tr", "fals") can't be parsed; drop that key.
  out = out.replace(/,?\s*"[^"]*"\s*:\s*(?:t|tr|tru|f|fa|fal|fals|n|nu|nul)$/, '');
  return out + closers.reverse().join('');
}

/** Best-effort parse of a reply that is still streaming; null when nothing usable yet. */
export function parsePartialAnswer(prefix: string): Answer | null {
  if (!prefix.trim()) return null;
  try {
    return asAnswer(JSON.parse(closePartialJson(prefix.trim())));
  } catch {
    return null; // e.g. cut off in the middle of a key; the next chunk will parse
  }
}

/** The mode to display: the app's own reading when the words settle it, otherwise Claude's. */
export function decideMode(steer: Steering, reply: Answer): AnswerMode {
  if (steer === 'auto') return reply.wantsSteps ? 'detailed' : 'brief';
  return steer;
}

/**
 * Lines to show under the question. Brief mode shows the answer alone (any
 * steps Claude included anyway are filtered out); detailed mode shows the
 * steps, then the answer.
 */
export function formatAnswer(reply: Answer, mode: AnswerMode): string {
  const answer = compactCode(reply.answer.replace(/^\n+|\s+$/g, ''));
  if (mode === 'brief') return answer ? `A: ${answer}` : '';
  const steps = reply.steps.map((step) => step.trim()).filter(Boolean);
  return [...steps, answer ? `A: ${answer}` : ''].filter(Boolean).join('\n');
}
