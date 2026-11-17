import { AudioInputSource, OsEventTypeList, type EvenHubEvent } from '@evenrealities/even_hub_sdk';
import { describe, expect, it, vi } from 'vitest';
import { AssistantApp, AUTO_LISTEN_MS, IDLE_TEXT, MENU, type AppBridge, type View } from '../src/app';
import type { Backend } from '../src/backend';
import type { AskOptions, ChatMessage, ClaudeReply } from '../src/claude';

const ev = (eventType: OsEventTypeList | undefined, from: 'textEvent' | 'sysEvent' = 'textEvent') =>
  ({ [from]: { eventType } }) as unknown as EvenHubEvent;
// Frames of a loud square wave, so the silence check lets them through.
function tone(bytes: number): Uint8Array {
  const pcm = new Uint8Array(bytes);
  const view = new DataView(pcm.buffer);
  for (let i = 0; i + 1 < bytes; i += 2) view.setInt16(i, i % 64 < 32 ? 3000 : -3000, true);
  return pcm;
}
const audio = (bytes = 3200) => ({ audioEvent: { audioPcm: tone(bytes) } }) as unknown as EvenHubEvent;
const silence = (bytes = 3200) => ({ audioEvent: { audioPcm: new Uint8Array(bytes) } }) as unknown as EvenHubEvent;
const menu = (itemID: number) => ({ menuItemClickEvent: { itemID } }) as unknown as EvenHubEvent;
const reply = (text: string) => ({ content: [{ type: 'text', text }] }) as unknown as ClaudeReply;
const json = (steps: string[], answer: string, wantsSteps = false) =>
  JSON.stringify({ wants_steps: wantsSteps, steps, answer });

type AskFn = (messages: ChatMessage[], opts: AskOptions & { signal: AbortSignal }) => Promise<ClaudeReply>;

function setup(
  overrides: Partial<Backend> & { question?: string; replyJson?: string; replyMessage?: (json: string) => ClaudeReply } = {},
) {
  let clock = 10_000;
  const shown: string[] = [];
  const shownOpts: ({ keepPage?: boolean; chart?: unknown } | undefined)[] = [];
  const view: View = {
    show: vi.fn((text: string, opts?: { keepPage?: boolean; chart?: unknown }) => {
      shown.push(text);
      shownOpts.push(opts);
    }),
    nextPage: vi.fn(() => true),
    prevPage: vi.fn(() => true),
  };
  const bridge = {
    audioControl: vi.fn(async () => true),
    captureImageFromCamera: vi.fn(async () => ({ base64: 'AAAA', mimeType: 'image/jpeg', name: 'p.jpg', path: '', size: 3 })),
    pickImageFromAlbum: vi.fn(async () => null),
    shutDownPageContainer: vi.fn(async () => true),
  } as unknown as AppBridge & Record<string, ReturnType<typeof vi.fn>>;
  const asked: ChatMessage[][] = [];
  const askOpts: (AskOptions & { signal: AbortSignal })[] = [];
  const replyJson = overrides.replyJson ?? json([], '2x');
  const backend: Backend = {
    transcribe: vi.fn(async () => overrides.question ?? 'find the derivative of x squared'),
    ask: vi.fn<AskFn>(async (messages, opts) => {
      asked.push(structuredClone(messages)); // snapshot: catches later edits to history
      askOpts.push(opts);
      opts.onText(replyJson.slice(0, Math.ceil(replyJson.length / 2))); // a partial chunk first
      opts.onText(replyJson);
      return overrides.replyMessage ? overrides.replyMessage(replyJson) : reply(replyJson);
    }),
    translate: vi.fn(async () => 'Soy sauce ramen - ¥850'),
    ...overrides,
  };
  const log = vi.fn();
  const tiles = [new Uint8Array([1]), new Uint8Array([2])];
  const renderChart = vi.fn(async () => tiles);
  const app = new AssistantApp(
    bridge,
    view,
    () => backend,
    log,
    async () => ({ base64: 'AAAA', mediaType: 'image/jpeg' }),
    () => clock,
    renderChart,
  );
  return {
    app,
    tiles,
    renderChart,
    view,
    bridge,
    backend,
    shown,
    shownOpts,
    asked,
    askOpts,
    log,
    last: () => shown[shown.length - 1],
    tick: (ms: number) => (clock += ms),
  };
}

async function askByHolding(t: ReturnType<typeof setup>, frames = 10) {
  t.app.handleEvent(ev(OsEventTypeList.LONG_PRESS_EVENT));
  for (let i = 0; i < frames; i++) t.app.handleEvent(audio());
  t.app.handleEvent(ev(OsEventTypeList.LONG_PRESS_RELEASE_EVENT));
}

describe('AssistantApp: asking', () => {
  it('hold to talk: opens the glasses mic, sends the WAV, shows just the answer under the question', async () => {
    const t = setup();
    await askByHolding(t);

    expect(t.bridge.audioControl).toHaveBeenCalledWith(true, AudioInputSource.Glasses);
    expect(t.bridge.audioControl).toHaveBeenCalledWith(false);
    await vi.waitFor(() => expect(t.log).toHaveBeenCalled());

    const wav = (t.backend.transcribe as ReturnType<typeof vi.fn>).mock.calls[0][0] as Uint8Array;
    expect(wav.length).toBe(44 + 10 * 3200);
    expect(t.asked[0]).toEqual([
      { role: 'user', content: '<question>find the derivative of x squared</question>\n<mode>auto</mode>' },
    ]);
    expect(t.last()).toBe('Q: find the derivative of x squared\nA: 2x');
    expect(t.log.mock.calls[0][0]).toMatchObject({ kind: 'ask', title: 'find the derivative of x squared', body: 'A: 2x' });
    expect(t.log.mock.calls[0][0].detail).toMatch(/^heard 1\.0 s, glasses mic \d+%$/);
  });

  it('a plain question never shows steps unless Claude judged that they were asked for', async () => {
    const t = setup({ replyJson: json(['d/dx x² = 2x', 'power rule'], '2x', false) });
    await askByHolding(t);
    await vi.waitFor(() => expect(t.log).toHaveBeenCalled());
    expect(t.shown.some((s) => s.includes('power rule'))).toBe(false);
    expect(t.last()).toBe('Q: find the derivative of x squared\nA: 2x');
  });

  it('a request the word patterns miss ("unpack that") is caught by Claude', async () => {
    const t = setup({
      question: 'Unpack that a little.',
      replyJson: json(['d/dx xⁿ = n·xⁿ⁻¹', 'so d/dx x² = 2x'], '2x', true),
    });
    await askByHolding(t);
    await vi.waitFor(() => expect(t.log).toHaveBeenCalled());
    expect(t.asked[0][0].content).toContain('<mode>auto</mode>');
    expect(t.last()).toBe('Q: Unpack that a little.\nd/dx xⁿ = n·xⁿ⁻¹\nso d/dx x² = 2x\nA: 2x');
  });

  it('an explicit opt-out wins even if Claude wants to show steps', async () => {
    const t = setup({
      question: 'just the answer, what is 17 times 23',
      replyJson: json(['17 × 23 = 17 × 20 + 17 × 3', '= 340 + 51'], '391', true),
    });
    await askByHolding(t);
    await vi.waitFor(() => expect(t.log).toHaveBeenCalled());
    expect(t.asked[0][0].content).toContain('<mode>brief</mode>');
    expect(t.last()).toBe('Q: just the answer, what is 17 times 23\nA: 391');
  });

  it('asking for steps shows the working line by line, then the answer', async () => {
    const t = setup({
      question: 'solve x squared plus 5x plus 6 equals 0 step by step',
      replyJson: json(['x² + 5x + 6 = 0', '(x + 2)(x + 3) = 0   factor', 'x + 2 = 0 or x + 3 = 0'], 'x = -2 or x = -3', true),
    });
    await askByHolding(t);
    await vi.waitFor(() => expect(t.log).toHaveBeenCalled());
    expect(t.asked[0][0].content).toContain('<mode>detailed</mode>');
    expect(t.askOpts[0].effort).toBe('medium');
    expect(t.last()).toBe(
      'Q: solve x squared plus 5x plus 6 equals 0 step by step\n' +
        'x² + 5x + 6 = 0\n(x + 2)(x + 3) = 0   factor\nx + 2 = 0 or x + 3 = 0\nA: x = -2 or x = -3',
    );
  });

  it('thinks harder on math, stays fast on everything else', async () => {
    const math = setup({ question: 'what is 17 times 23' });
    await askByHolding(math);
    await vi.waitFor(() => expect(math.log).toHaveBeenCalled());
    expect(math.askOpts[0].effort).toBe('medium');

    const fact = setup({ question: 'what is the capital of Japan', replyJson: json([], 'Tokyo') });
    await askByHolding(fact);
    await vi.waitFor(() => expect(fact.log).toHaveBeenCalled());
    expect(fact.askOpts[0].effort).toBe('low');
    expect(fact.last()).toBe('Q: what is the capital of Japan\nA: Tokyo');
  });

  it('shows "Thinking..." until the answer starts arriving, never raw JSON', async () => {
    const t = setup();
    await askByHolding(t);
    await vi.waitFor(() => expect(t.log).toHaveBeenCalled());
    expect(t.shown).toContain('Q: find the derivative of x squared\nThinking...');
    expect(t.shown.some((s) => s.includes('{') || s.includes('"answer"'))).toBe(false);
  });

  it('a reply that is not JSON is shown as the answer', async () => {
    const t = setup({ replyJson: 'Sorry, I could not hear that clearly.' });
    await askByHolding(t);
    await vi.waitFor(() => expect(t.log).toHaveBeenCalled());
    expect(t.last()).toBe('Q: find the derivative of x squared\nA: Sorry, I could not hear that clearly.');
  });

  it('remembers the conversation for follow-up questions', async () => {
    const t = setup();
    await askByHolding(t);
    await vi.waitFor(() => expect(t.log).toHaveBeenCalledTimes(1));
    t.tick(5000);
    await askByHolding(t);
    await vi.waitFor(() => expect(t.log).toHaveBeenCalledTimes(2));

    expect(t.asked[1].map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
  });

  it('only ever appends to the history, passing thinking blocks back unchanged', async () => {
    const withThinking = (text: string) =>
      ({
        stop_reason: 'end_turn',
        content: [
          { type: 'thinking', thinking: '', signature: 'sig-abc' },
          { type: 'text', text },
        ],
      }) as unknown as ClaudeReply;
    const t = setup({ replyMessage: withThinking });
    await askByHolding(t);
    await vi.waitFor(() => expect(t.log).toHaveBeenCalledTimes(1));
    t.tick(5000);
    await askByHolding(t);
    await vi.waitFor(() => expect(t.log).toHaveBeenCalledTimes(2));

    expect(t.asked[1][0]).toEqual(t.asked[0][0]); // the first question, byte for byte
    expect(t.asked[1][1]).toEqual({ role: 'assistant', content: withThinking(json([], '2x')).content });
  });

  it('after a fallback mid-answer, drops the thinking from before the switch (per the API docs)', async () => {
    const t = setup({
      replyMessage: (text) =>
        ({
          stop_reason: 'end_turn',
          content: [
            { type: 'thinking', thinking: '', signature: 'declined-model' },
            { type: 'text', text: '{"steps":[],"ans' },
            { type: 'fallback', from: { model: 'claude-opus-5-5' }, to: { model: 'claude-opus-4-8' } },
            { type: 'thinking', thinking: '', signature: 'fallback-model' },
            { type: 'text', text },
          ],
        }) as unknown as ClaudeReply,
    });
    await askByHolding(t);
    await vi.waitFor(() => expect(t.log).toHaveBeenCalledTimes(1));
    t.tick(5000);
    await askByHolding(t);
    await vi.waitFor(() => expect(t.log).toHaveBeenCalledTimes(2));

    const kept = t.asked[1][1].content as { type: string; signature?: string }[];
    expect(kept.map((b) => b.type)).toEqual(['text', 'thinking', 'text']);
    expect(kept.some((b) => b.signature === 'declined-model')).toBe(false);
  });

  it('marks an answer that was cut off', async () => {
    const t = setup({
      replyJson: '{"steps":[],"answer":"x = -2 or',
      replyMessage: (text) => ({ stop_reason: 'max_tokens', content: [{ type: 'text', text }] }) as unknown as ClaudeReply,
    });
    await askByHolding(t);
    await vi.waitFor(() => expect(t.log).toHaveBeenCalled());
    expect(t.last()).toBe('Q: find the derivative of x squared\nA: x = -2 or\n(Cut off. Ask again.)');
  });

  it('an empty answer shows "(no answer)", not JSON', async () => {
    const t = setup({ replyJson: json([], '') });
    await askByHolding(t);
    await vi.waitFor(() => expect(t.log).toHaveBeenCalled());
    expect(t.last()).toBe('Q: find the derivative of x squared\nA: (no answer)');
  });

  it('keeps thinking hard on a short follow-up to a math question', async () => {
    let question = 'what is 17 times 23';
    const t = setup({ transcribe: vi.fn(async () => question) });
    await askByHolding(t);
    await vi.waitFor(() => expect(t.log).toHaveBeenCalledTimes(1));
    question = 'are you sure';
    t.tick(5000);
    await askByHolding(t);
    await vi.waitFor(() => expect(t.log).toHaveBeenCalledTimes(2));
    expect(t.askOpts.map((o) => o.effort)).toEqual(['medium', 'medium']);
  });

  it('when the history starts over, the last question and answer carry over as text', async () => {
    const t = setup();
    for (let i = 0; i < 21; i++) {
      await askByHolding(t);
      await vi.waitFor(() => expect(t.log).toHaveBeenCalledTimes(i + 1));
      t.tick(5000);
    }
    const afterReset = t.asked[20];
    expect(afterReset.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(afterReset[1].content).toBe(json([], '2x')); // plain text, no thinking blocks
  });

  it('streams and finishes on the page being read; status screens go back to page 1', async () => {
    const t = setup();
    await askByHolding(t);
    await vi.waitFor(() => expect(t.log).toHaveBeenCalled());
    const answerShows = t.shown.map((s, i) => [s, t.shownOpts[i]] as const).filter(([s]) => s.includes('A: '));
    expect(answerShows.length).toBeGreaterThan(0);
    answerShows.forEach(([, opts]) => expect(opts).toEqual({ keepPage: true }));
    const thinking = t.shown.indexOf('Q: find the derivative of x squared\nThinking...');
    expect(t.shownOpts[thinking]?.keepPage).toBeFalsy();
  });

  it('New chat clears the conversation', async () => {
    const t = setup();
    await askByHolding(t);
    await vi.waitFor(() => expect(t.log).toHaveBeenCalledTimes(1));
    t.app.handleEvent(menu(MENU.newChat));
    t.tick(5000);
    await askByHolding(t);
    await vi.waitFor(() => expect(t.log).toHaveBeenCalledTimes(2));

    expect(t.asked[1]).toHaveLength(1);
  });
});

describe('AssistantApp: input and recording', () => {
  it('records from the phone (or whatever mic the phone uses) when that is chosen', async () => {
    const t = setup();
    t.app.micSource = AudioInputSource.Phone;
    await askByHolding(t);
    await vi.waitFor(() => expect(t.log).toHaveBeenCalled());
    expect(t.bridge.audioControl).toHaveBeenCalledWith(true, AudioInputSource.Phone);
    expect(t.log.mock.calls[0][0].detail).toMatch(/phone mic \d+%/);
  });

  it('a recording of pure silence is not sent (Whisper would invent words for it)', async () => {
    const t = setup();
    t.app.handleEvent(ev(OsEventTypeList.LONG_PRESS_EVENT));
    for (let i = 0; i < 10; i++) t.app.handleEvent(silence());
    t.app.handleEvent(ev(OsEventTypeList.LONG_PRESS_RELEASE_EVENT));
    await vi.waitFor(() => expect(t.last()).toMatch(/only silence/));
    expect(t.backend.transcribe).not.toHaveBeenCalled();
  });

  it('a too-short recording is not sent', async () => {
    const t = setup();
    await askByHolding(t, 2); // 200 ms
    await vi.waitFor(() => expect(t.last()).toMatch(/Didn't hear anything/));
    expect(t.backend.transcribe).not.toHaveBeenCalled();
  });

  it('tap to start, tap again to send (tap arrives with no event type)', async () => {
    const t = setup();
    t.app.handleEvent(ev(undefined));
    for (let i = 0; i < 8; i++) t.app.handleEvent(audio());
    t.tick(3000); // a few seconds of speaking
    t.app.handleEvent(ev(OsEventTypeList.CLICK_EVENT, 'sysEvent'));
    await vi.waitFor(() => expect(t.log).toHaveBeenCalled());
    expect(t.last()).toContain('A: 2x');
  });

  it('ignores the tap that some inputs send right after a long press ends', async () => {
    const t = setup({ transcribe: vi.fn(() => new Promise<string>(() => {})) }); // stays busy
    await askByHolding(t);
    t.app.handleEvent(ev(OsEventTypeList.CLICK_EVENT));
    const opens = (t.bridge.audioControl as ReturnType<typeof vi.fn>).mock.calls.filter(([open]) => open === true);
    expect(opens).toHaveLength(1); // no second recording started
  });

  it('holding again while an answer streams cancels it and starts listening', async () => {
    let signal: AbortSignal | undefined;
    const t = setup({
      ask: vi.fn<AskFn>((_m, opts) => {
        signal = opts.signal;
        return new Promise<ClaudeReply>(() => {});
      }),
    });
    await askByHolding(t);
    await vi.waitFor(() => expect(signal).toBeDefined());
    t.tick(5000);
    t.app.handleEvent(ev(OsEventTypeList.LONG_PRESS_EVENT));
    expect(signal!.aborted).toBe(true);
    expect(t.last()).toMatch(/^Starting mic/);
  });

  it('says "speak now" only once audio is actually flowing', () => {
    const t = setup();
    t.app.handleEvent(ev(OsEventTypeList.LONG_PRESS_EVENT));
    expect(t.last()).toBe('Starting mic...\nKeep holding.');
    t.app.handleEvent(audio());
    expect(t.last()).toBe('Listening - speak now.\nLet go to send.');
    t.app.handleEvent(audio());
    expect(t.shown.filter((s) => s.startsWith('Listening'))).toHaveLength(1);
  });

  it('turns the mic off if released before it finished opening', async () => {
    let finishOpening: (ok: boolean) => void = () => {};
    const t = setup();
    t.bridge.audioControl = vi.fn((open: boolean) =>
      open ? new Promise<boolean>((resolve) => (finishOpening = resolve)) : Promise.resolve(true),
    ) as never;
    t.app.handleEvent(ev(OsEventTypeList.LONG_PRESS_EVENT));
    t.app.handleEvent(ev(OsEventTypeList.LONG_PRESS_RELEASE_EVENT)); // let go too early
    finishOpening(true); // the mic comes on late
    await vi.waitFor(() =>
      expect((t.bridge.audioControl as ReturnType<typeof vi.fn>).mock.calls.filter(([open]) => open === false)).toHaveLength(2),
    );
    expect(t.last()).toMatch(/Didn't hear anything/);
  });

  it('shows a readable error and logs it', async () => {
    const t = setup({ transcribe: vi.fn(async () => Promise.reject(new Error('boom'))) });
    await askByHolding(t);
    await vi.waitFor(() => expect(t.last()).toBe('boom'));
    expect(t.log.mock.calls[0][0]).toMatchObject({ kind: 'error', body: 'boom' });
  });

  it('swipes page through long answers', () => {
    const t = setup();
    t.app.handleEvent(ev(OsEventTypeList.SCROLL_BOTTOM_EVENT));
    t.app.handleEvent(ev(OsEventTypeList.SCROLL_TOP_EVENT));
    expect(t.view.nextPage).toHaveBeenCalledOnce();
    expect(t.view.prevPage).toHaveBeenCalledOnce();
  });
});

describe('AssistantApp: opening and leaving', () => {
  it('double-tap leaves through the system exit dialog, from either envelope', async () => {
    for (const from of ['textEvent', 'sysEvent'] as const) {
      const t = setup();
      t.app.handleEvent(ev(OsEventTypeList.DOUBLE_CLICK_EVENT, from));
      await vi.waitFor(() => expect(t.bridge.shutDownPageContainer).toHaveBeenCalledWith(1));
    }
  });

  it('double-tap mid-recording stops the mic, sends nothing, and still asks to exit', async () => {
    const t = setup();
    t.app.handleEvent(ev(OsEventTypeList.LONG_PRESS_EVENT));
    for (let i = 0; i < 8; i++) t.app.handleEvent(audio());
    t.app.handleEvent(ev(OsEventTypeList.DOUBLE_CLICK_EVENT, 'sysEvent'));
    await vi.waitFor(() => expect(t.bridge.shutDownPageContainer).toHaveBeenCalledWith(1));
    expect(t.bridge.audioControl).toHaveBeenCalledWith(false);
    expect(t.backend.transcribe).not.toHaveBeenCalled();
    expect(t.last()).toBe(IDLE_TEXT);
  });

  it('two quick taps count as a double-tap and leave, even if the glasses report them as taps', async () => {
    const t = setup();
    t.app.handleEvent(ev(OsEventTypeList.CLICK_EVENT));
    t.tick(200);
    t.app.handleEvent(ev(OsEventTypeList.CLICK_EVENT));
    await vi.waitFor(() => expect(t.bridge.shutDownPageContainer).toHaveBeenCalledWith(1));
    expect(t.backend.transcribe).not.toHaveBeenCalled();
    expect(t.bridge.audioControl).toHaveBeenCalledWith(false); // the first tap's recording is stopped
  });

  it('one exit request per double-tap, however many ways the glasses report it', async () => {
    const t = setup();
    t.app.handleEvent(ev(OsEventTypeList.CLICK_EVENT));
    t.tick(200);
    t.app.handleEvent(ev(OsEventTypeList.CLICK_EVENT));
    t.app.handleEvent(ev(OsEventTypeList.DOUBLE_CLICK_EVENT, 'sysEvent'));
    await vi.waitFor(() => expect(t.bridge.shutDownPageContainer).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(t.bridge.shutDownPageContainer).toHaveBeenCalledTimes(1);
  });

  it('says so when the Even app refuses the exit', async () => {
    const t = setup();
    t.bridge.shutDownPageContainer = vi.fn(async () => false) as never;
    t.app.handleEvent(ev(OsEventTypeList.DOUBLE_CLICK_EVENT, 'sysEvent'));
    await vi.waitFor(() => expect(t.last()).toMatch(/Couldn't exit/));
    expect(t.log.mock.calls[0][0]).toMatchObject({ kind: 'error', title: 'Exit' });
  });

  it('opened from the glasses menu: listens at once, and a tap sends', async () => {
    const t = setup();
    t.app.listenOnLaunch();
    expect(t.bridge.audioControl).toHaveBeenCalledWith(true, AudioInputSource.Glasses);
    for (let i = 0; i < 8; i++) t.app.handleEvent(audio());
    expect(t.last()).toBe('Listening - speak now.\nTap to send, or hold the ring and let go.');
    t.app.handleEvent(ev(OsEventTypeList.CLICK_EVENT));
    await vi.waitFor(() => expect(t.log).toHaveBeenCalled());
    expect(t.last()).toContain('A: 2x');
  });

  it('opened from the glasses menu: holding the ring and letting go sends everything heard so far', async () => {
    const t = setup();
    t.app.listenOnLaunch();
    for (let i = 0; i < 4; i++) t.app.handleEvent(audio());
    t.app.handleEvent(ev(OsEventTypeList.LONG_PRESS_EVENT));
    for (let i = 0; i < 4; i++) t.app.handleEvent(audio());
    t.app.handleEvent(ev(OsEventTypeList.LONG_PRESS_RELEASE_EVENT));
    await vi.waitFor(() => expect(t.log).toHaveBeenCalled());
    const opens = (t.bridge.audioControl as ReturnType<typeof vi.fn>).mock.calls.filter(([open]) => open === true);
    expect(opens).toHaveLength(1); // the mic was already on
    const wav = (t.backend.transcribe as ReturnType<typeof vi.fn>).mock.calls[0][0] as Uint8Array;
    expect(wav.length).toBe(44 + 8 * 3200);
  });

  it('opened from the glasses menu and nothing sent: the recording is dropped, not transcribed', async () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      t.app.listenOnLaunch();
      for (let i = 0; i < 8; i++) t.app.handleEvent(audio());
      await vi.advanceTimersByTimeAsync(AUTO_LISTEN_MS + 1);
      expect(t.backend.transcribe).not.toHaveBeenCalled();
      expect(t.bridge.audioControl).toHaveBeenCalledWith(false);
      expect(t.last()).toBe(`Didn't hear anything.\n${IDLE_TEXT}`);
      // And it is ready for a normal question afterwards.
      t.app.handleEvent(ev(OsEventTypeList.LONG_PRESS_EVENT));
      expect(t.last()).toBe('Starting mic...\nKeep holding.');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a held question is still sent when it runs out of time', async () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      t.app.handleEvent(ev(OsEventTypeList.LONG_PRESS_EVENT));
      for (let i = 0; i < 8; i++) t.app.handleEvent(audio());
      await vi.advanceTimersByTimeAsync(45_001);
      expect(t.backend.transcribe).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('AssistantApp: graphs', () => {
  const chartJson = JSON.stringify({
    wants_steps: false,
    chart: { kind: 'line', title: 'y = x²', x_label: 'x', y_label: 'y', series: [{ label: '', points: [[-1, 1], [0, 0], [1, 1]] }], bars: [] },
    steps: [],
    answer: 'parabola, vertex (0, 0)',
  });

  it('draws the chart Claude described and shows it beside the answer; the layout is reserved while streaming', async () => {
    const t = setup({
      question: 'graph x squared',
      ask: vi.fn<AskFn>(async (_m, opts) => {
        opts.onText(chartJson.slice(0, chartJson.length - 6)); // the chart is complete, the answer still arriving
        opts.onText(chartJson);
        return reply(chartJson);
      }),
    });
    await askByHolding(t);
    await vi.waitFor(() => expect(t.log).toHaveBeenCalled());
    expect(t.renderChart).toHaveBeenCalledWith(expect.objectContaining({ kind: 'line', title: 'y = x²' }));
    const streaming = t.shown.findIndex((s) => s.startsWith('Q: graph x squared\nA: parabola'));
    expect(t.shownOpts[streaming]).toEqual({ keepPage: true, chart: 'pending' });
    expect(t.last()).toBe('Q: graph x squared\nA: parabola, vertex (0, 0)');
    expect(t.shownOpts.at(-1)).toEqual({ keepPage: true, chart: t.tiles });
    expect(t.log.mock.calls[0][0]).toMatchObject({ body: 'A: parabola, vertex (0, 0)', detail: expect.stringContaining('graph shown') });
  });

  it('an ordinary answer never reserves room for a chart', async () => {
    const t = setup();
    await askByHolding(t);
    await vi.waitFor(() => expect(t.log).toHaveBeenCalled());
    expect(t.renderChart).not.toHaveBeenCalled();
    expect(t.shownOpts.filter((o) => o?.chart)).toHaveLength(0);
  });

  it('if the picture cannot be drawn, the answer still shows, full width', async () => {
    const t = setup({ question: 'graph x squared', replyJson: chartJson });
    t.renderChart.mockRejectedValue(new Error('no canvas'));
    await askByHolding(t);
    await vi.waitFor(() => expect(t.log).toHaveBeenCalled());
    expect(t.last()).toBe('Q: graph x squared\nA: parabola, vertex (0, 0)');
    expect(t.shownOpts.at(-1)).toEqual({ keepPage: true, chart: undefined });
  });
});

describe('AssistantApp: photo translation', () => {
  it('Translate photo: camera on the phone, translation on the glasses', async () => {
    const t = setup();
    t.app.handleEvent(menu(MENU.photo));
    await vi.waitFor(() => expect(t.log).toHaveBeenCalled());
    expect(t.bridge.captureImageFromCamera).toHaveBeenCalled();
    expect(t.backend.translate).toHaveBeenCalledWith(
      { base64: 'AAAA', mediaType: 'image/jpeg' },
      expect.any(Function),
      expect.any(AbortSignal),
    );
    expect(t.last()).toBe('Soy sauce ramen - ¥850');
  });

  it('cancelling the photo picker shows a message', async () => {
    const t = setup();
    t.app.handleEvent(menu(MENU.album));
    await vi.waitFor(() => expect(t.last()).toMatch(/^No photo/));
    expect(t.backend.translate).not.toHaveBeenCalled();
  });
});
