import { describe, expect, it } from 'vitest';
import { decideMode, formatAnswer, parseAnswer, parsePartialAnswer } from '../src/answer';

const FULL = JSON.stringify({
  wants_steps: true,
  steps: ['x² + 5x + 6 = 0', '(x + 2)(x + 3) = 0   "factor"', 'x = -2 or x = -3 \\ done', 'ラーメン ¥850'],
  answer: 'x = -2 or x = -3',
});

describe('parseAnswer', () => {
  it('reads the JSON reply', () => {
    expect(parseAnswer('{"wants_steps":false,"steps":[],"answer":"2x"}')).toEqual({ wantsSteps: false, steps: [], answer: '2x' });
    expect(parseAnswer('{"wants_steps":true,"steps":["a"],"answer":"b"}')).toEqual({ wantsSteps: true, steps: ['a'], answer: 'b' });
  });

  it('treats non-JSON text as the answer', () => {
    expect(parseAnswer('  Tokyo  ')).toEqual({ wantsSteps: false, steps: [], answer: 'Tokyo' });
  });

  it('tolerates missing or wrong-typed fields', () => {
    expect(parseAnswer('{"answer":"5"}')).toEqual({ wantsSteps: false, steps: [], answer: '5' });
    expect(parseAnswer('{"wants_steps":"yes","steps":["a",3,null],"answer":"b"}')).toEqual({
      wantsSteps: false,
      steps: ['a'],
      answer: 'b',
    });
  });

  it('never returns raw JSON as the answer', () => {
    expect(parseAnswer('{}')).toEqual({ wantsSteps: false, steps: [], answer: '' });
    expect(parseAnswer('{"wants_steps":false,"steps":[],"answer":""}')).toEqual({ wantsSteps: false, steps: [], answer: '' });
    expect(parseAnswer('{"ste')).toEqual({ wantsSteps: false, steps: [], answer: '' });
  });

  it('keeps what arrived when the reply was cut off mid-JSON', () => {
    expect(parseAnswer('{"wants_steps":true,"steps":["x² = 4","x = ±2"],"answer":"x = ±')).toEqual({
      wantsSteps: true,
      steps: ['x² = 4', 'x = ±2'],
      answer: 'x = ±',
    });
  });
});

describe('parsePartialAnswer', () => {
  it('never throws on any prefix of a streamed reply, and only ever grows toward the final value', () => {
    const final = JSON.parse(FULL);
    for (let i = 0; i <= FULL.length; i++) {
      const partial = parsePartialAnswer(FULL.slice(0, i));
      if (!partial) continue;
      expect(final.answer.startsWith(partial.answer)).toBe(true);
      expect(partial.steps.length).toBeLessThanOrEqual(final.steps.length);
      partial.steps.forEach((step, k) => expect(final.steps[k].startsWith(step)).toBe(true));
      if (partial.wantsSteps) expect(final.wants_steps).toBe(true);
    }
    expect(parsePartialAnswer(FULL)).toEqual({ wantsSteps: true, steps: final.steps, answer: final.answer });
  });

  it('knows wants_steps as soon as it arrives, and shows steps as they arrive', () => {
    expect(parsePartialAnswer('{"wants_steps":tr')).toEqual({ wantsSteps: false, steps: [], answer: '' });
    expect(parsePartialAnswer('{"wants_steps":true,"steps":["x² + 5x + 6 = 0","(x + 2)(x')).toEqual({
      wantsSteps: true,
      steps: ['x² + 5x + 6 = 0', '(x + 2)(x'],
      answer: '',
    });
    expect(parsePartialAnswer('{"wants_steps":false,"steps":[],"answer":"x = -')).toEqual({
      wantsSteps: false,
      steps: [],
      answer: 'x = -',
    });
  });

  it('returns null when nothing usable has arrived yet', () => {
    expect(parsePartialAnswer('')).toBeNull();
    expect(parsePartialAnswer('{"wan')).toBeNull();
  });
});

describe('decideMode', () => {
  const said = (wantsSteps: boolean) => ({ wantsSteps, steps: ['x² = 4'], answer: 'x = ±2' });

  it('follows Claude only when the words did not settle it', () => {
    expect(decideMode('auto', said(true))).toBe('detailed');
    expect(decideMode('auto', said(false))).toBe('brief');
  });

  it('an explicit opt-out wins over Claude, and so does an explicit request', () => {
    expect(decideMode('brief', said(true))).toBe('brief');
    expect(decideMode('detailed', said(false))).toBe('detailed');
  });
});

describe('formatAnswer', () => {
  const reply = { wantsSteps: true, steps: ['x² = 4', 'x = ±√4'], answer: 'x = ±2' };

  it('brief: the answer only, steps filtered out', () => {
    expect(formatAnswer(reply, 'brief')).toBe('A: x = ±2');
  });

  it('detailed: steps line by line, then the answer', () => {
    expect(formatAnswer(reply, 'detailed')).toBe('x² = 4\nx = ±√4\nA: x = ±2');
  });

  it('is empty until there is something to show', () => {
    expect(formatAnswer({ wantsSteps: false, steps: [], answer: '' }, 'brief')).toBe('');
    expect(formatAnswer({ wantsSteps: true, steps: ['  '], answer: ' ' }, 'detailed')).toBe('');
  });
});
