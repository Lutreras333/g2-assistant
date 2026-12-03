import { describe, expect, it } from 'vitest';
import { ANSWER_SCHEMA } from '../src/answer';
import { ClaudeRefusal, ask, askSystem, historyContent, questionMessage, type ClaudeReply } from '../src/claude';

// A stand-in for the Anthropic client: records the request and replays text deltas
// (with the SDK's per-block snapshot, which the app must not rely on).
function fakeClient(deltas: string[], final: Partial<ClaudeReply> = { stop_reason: 'end_turn', content: [] }) {
  const requests: Record<string, unknown>[] = [];
  const client = {
    beta: {
      messages: {
        stream(params: Record<string, unknown>) {
          requests.push(params);
          const handlers: ((delta: string, snapshot: string) => void)[] = [];
          return {
            on(event: string, handler: (delta: string, snapshot: string) => void) {
              if (event === 'text') handlers.push(handler);
              return this;
            },
            async finalMessage() {
              for (const delta of deltas) handlers.forEach((handler) => handler(delta, 'only-this-block'));
              return final;
            },
          };
        },
      },
    },
  };
  return { client: client as never, requests };
}

describe('ask', () => {
  it('asks for the JSON answer format, streaming, with the refusal fallback on', async () => {
    const { client, requests } = fakeClient([]);
    await ask(client, 'claude-opus-5-5', [questionMessage('what is 2 plus 2', 'auto')], { effort: 'medium', onText: () => {} });
    expect(requests[0]).toMatchObject({
      model: 'claude-opus-5-5',
      max_tokens: 64000,
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: ANSWER_SCHEMA } },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      messages: [{ role: 'user', content: '<question>what is 2 plus 2</question>\n<mode>auto</mode>' }],
    });
  });

  it('leaves the fallback off for models that do not support it', async () => {
    const { client, requests } = fakeClient([]);
    await ask(client, 'claude-haiku-5-5', [questionMessage('hi', 'auto')], { effort: 'low', onText: () => {} });
    expect(requests[0]).not.toHaveProperty('fallbacks');
    expect(requests[0]).not.toHaveProperty('betas');
  });

  it('passes on everything received so far, even when the reply continues in a new block', async () => {
    const seen: string[] = [];
    const { client } = fakeClient(['{"wants_steps":false,', '"steps":[],"ans', 'wer":"2x"}']);
    await ask(client, 'claude-opus-5-5', [questionMessage('q', 'auto')], { effort: 'low', onText: (s) => seen.push(s) });
    expect(seen).toEqual([
      '{"wants_steps":false,',
      '{"wants_steps":false,"steps":[],"ans',
      '{"wants_steps":false,"steps":[],"answer":"2x"}',
    ]);
  });

  it('turns a refusal into an error the app can show', async () => {
    const { client } = fakeClient([], {
      stop_reason: 'refusal',
      stop_details: { type: 'refusal', category: null, explanation: 'Declined.' },
      content: [],
    } as unknown as ClaudeReply);
    await expect(
      ask(client, 'claude-opus-5-5', [questionMessage('q', 'auto')], { effort: 'low', onText: () => {} }),
    ).rejects.toThrow(ClaudeRefusal);
  });
});

describe('style notes', () => {
  const NOTES = 'Answer in Spanish.\nIndent code with tabs.';

  it('ships no personal style: with no notes the instructions are the built-in ones only', async () => {
    expect(askSystem()).toBe(askSystem('   \n'));
    expect(askSystem()).not.toContain('style notes. Follow them');
    const { client, requests } = fakeClient([]);
    await ask(client, 'claude-opus-5-5', [questionMessage('q', 'auto')], { effort: 'low', onText: () => {} });
    expect(requests[0].system).toBe(askSystem());
  });

  it("adds the user's own notes from Settings after the built-in instructions", async () => {
    const system = askSystem(`  ${NOTES}\n`);
    expect(system.startsWith(askSystem())).toBe(true);
    expect(system.endsWith(`Follow them unless the question itself says otherwise:\n${NOTES}`)).toBe(true);
    const { client, requests } = fakeClient([]);
    await ask(client, 'claude-opus-5-5', [questionMessage('q', 'auto')], {
      effort: 'low',
      onText: () => {},
      styleNotes: NOTES,
    });
    expect(requests[0].system).toBe(system);
  });
});

describe('historyContent', () => {
  it('keeps a normal reply unchanged', () => {
    const content = [
      { type: 'thinking', thinking: '', signature: 's' },
      { type: 'text', text: 'x' },
    ] as unknown as ClaudeReply['content'];
    expect(historyContent(content)).toBe(content);
  });
});
