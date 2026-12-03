import {
  AudioInputSource,
  OsEventTypeList,
  type EvenAppBridge,
  type EvenHubEvent,
} from '@evenrealities/even_hub_sdk';
import { decideMode, formatAnswer, parseAnswer, parsePartialAnswer, type Answer } from './answer';
import { MissingKeyError, type Backend } from './backend';
import {
  describeClaudeError,
  historyContent,
  isAbort,
  questionMessage,
  replyText,
  wasCutOff,
  type ChatMessage,
  type PreparedImage,
} from './claude';
import { renderChartTiles, type Chart, type ChartTiles } from './chart';
import { questionHeader } from './display';
import { debugLog, type MenuItem } from './glasses';
import { prepareImage } from './image';
import { effortFor, steering, type Effort } from './modes';
import { SttError } from './stt';
import { pcmDurationMs, pcmLevel, pcmToWav } from './wav';

export type AppBridge = Pick<
  EvenAppBridge,
  'audioControl' | 'captureImageFromCamera' | 'pickImageFromAlbum' | 'shutDownPageContainer'
>;

export interface View {
  /** `chart`: tiles to draw beside the text, or 'pending' to make room for a chart still being drawn. */
  show(text: string, opts?: { keepPage?: boolean; chart?: ChartTiles | 'pending' }): void;
  nextPage(): boolean;
  prevPage(): boolean;
}

export interface LogEntry {
  kind: 'ask' | 'translate' | 'error';
  title: string;
  body: string;
  at: Date;
  /** Small print under the entry: how long the recording was, how loud, whether a graph was shown. */
  detail?: string;
}

export const MENU = { newChat: 1, photo: 2, album: 3, exit: 4 } as const;
export const MENU_ITEMS: readonly MenuItem[] = [
  { id: MENU.newChat, name: 'New chat' },
  { id: MENU.photo, name: 'Translate photo' },
  { id: MENU.album, name: 'Translate saved photo' },
  { id: MENU.exit, name: 'Exit' },
];

export const IDLE_TEXT = 'Ready.\nHold the ring and ask anything, then let go.\nOr tap once to start and tap again to send.\nDouble-tap to exit.';

const MIN_SPEECH_MS = 400;
const MAX_LISTEN_MS = 45_000;
// Opened from the glasses menu, the app listens right away. A recording nobody
// sent (no tap, no hold) within this time is dropped, never transcribed.
export const AUTO_LISTEN_MS = 20_000;
// Some inputs send a tap right after a long press ends; ignore it.
const CLICK_AFTER_HOLD_MS = 700;
// Two taps this close together are a double-tap, even if the glasses report them as taps.
const DOUBLE_TAP_MS = 450;
// One exit request per double-tap, however many ways the glasses report it.
const EXIT_DEBOUNCE_MS = 1000;
// RMS below this (about -56 dBFS) is a dead or muted mic, not quiet speech. Whisper
// invents words for silence, so such a recording is never sent.
const SILENCE_LEVEL = 0.0015;
// Speech at this RMS reads as a "100%" mic level on the phone page.
const LOUD_LEVEL = 0.1;
// Follow-up questions see the earlier ones. The history is only ever appended
// to (editing it would invalidate Claude's thinking blocks), so after this
// many messages it starts over as a new chat.
const MAX_HISTORY_MESSAGES = 40;

type Mode = 'idle' | 'listening' | 'busy';
// How the recording started, which decides how it is sent.
type ListenKind = 'hold' | 'tap' | 'auto';

const LISTENING_TEXT: Record<ListenKind, string> = {
  hold: 'Listening - speak now.\nLet go to send.',
  tap: 'Listening - speak now.\nTap again to send.',
  auto: 'Listening - speak now.\nTap to send, or hold the ring and let go.',
};

function describeError(err: unknown): string {
  if (err instanceof MissingKeyError || err instanceof SttError) return err.message;
  const claude = describeClaudeError(err);
  if (claude) return claude;
  return err instanceof Error ? err.message : String(err);
}

export class AssistantApp {
  private mode: Mode = 'idle';
  private listenKind: ListenKind = 'hold';
  private micLive = false; // first audio frame has arrived for this recording
  private frames: Uint8Array[] = [];
  private frameBytes = 0;
  private listenTimer: ReturnType<typeof setTimeout> | undefined;
  private lastHoldEnd = -Infinity;
  private lastClick = -Infinity;
  private lastExit = -Infinity;
  private seq = 0; // bumps on every new action; stale async work checks it and bails
  private abort: AbortController | null = null;
  private history: ChatMessage[] = [];
  // The latest question and the answer's text, kept when the history starts over
  // so a "show me the steps" right after a reset still knows what it refers to.
  private lastExchange: { question: ChatMessage; answerJson: string } | null = null;
  private lastEffort: Effort | undefined; // for follow-ups like "are you sure?"
  /** Which microphone records: the glasses, or the phone (and whatever earbuds or mic the phone uses). */
  micSource: AudioInputSource = AudioInputSource.Glasses;

  constructor(
    private readonly bridge: AppBridge,
    private readonly view: View,
    private readonly getBackend: () => Backend,
    private readonly log: (entry: LogEntry) => void = () => {},
    private readonly prepare: (asset: { base64: string; mimeType: string }) => Promise<PreparedImage> = prepareImage,
    private readonly now: () => number = () => Date.now(),
    private readonly renderChart: (chart: Chart) => Promise<ChartTiles> = renderChartTiles,
    private readonly silenceLevel: number = SILENCE_LEVEL,
  ) {}

  handleEvent(event: EvenHubEvent): void {
    const audio = event.audioEvent;
    if (audio) {
      if (this.mode === 'listening') {
        this.frames.push(audio.audioPcm);
        this.frameBytes += audio.audioPcm.length;
        if (!this.micLive) {
          // The mic can take a second to come on; only now is speech being captured.
          this.micLive = true;
          this.view.show(this.listeningText());
        }
      }
      return;
    }
    if (event.menuItemClickEvent) {
      void this.onMenu(Number(event.menuItemClickEvent.itemID));
      return;
    }
    // Double-tap leaves the app, whichever envelope carries it, like every Even app.
    const envelopes = [event.textEvent, event.sysEvent, event.listEvent];
    if (envelopes.some((e) => e?.eventType === OsEventTypeList.DOUBLE_CLICK_EVENT)) {
      debugLog('double-tap: exit');
      void this.exit();
      return;
    }
    const input = event.textEvent ?? event.sysEvent ?? event.listEvent;
    if (!input) return;
    debugLog('event', input.eventType, 'mode', this.mode);
    switch (input.eventType) {
      case OsEventTypeList.LONG_PRESS_EVENT:
        void this.startListening('hold');
        break;
      case OsEventTypeList.LONG_PRESS_RELEASE_EVENT:
        this.lastHoldEnd = this.now();
        if (this.mode === 'listening' && this.listenKind === 'hold') void this.finishListening();
        break;
      case OsEventTypeList.SCROLL_BOTTOM_EVENT:
        this.view.nextPage();
        break;
      case OsEventTypeList.SCROLL_TOP_EVENT:
        this.view.prevPage();
        break;
      case OsEventTypeList.FOREGROUND_EXIT_EVENT:
      case OsEventTypeList.SYSTEM_EXIT_EVENT:
      case OsEventTypeList.ABNORMAL_EXIT_EVENT:
        this.cancelAll();
        break;
      // A tap's event type is 0, which can arrive omitted (undefined).
      case OsEventTypeList.CLICK_EVENT:
      case undefined:
        this.onClick();
        break;
      default:
        break;
    }
  }

  private onClick(): void {
    const now = this.now();
    if (now - this.lastHoldEnd < CLICK_AFTER_HOLD_MS) return;
    const quickSecondTap = now - this.lastClick < DOUBLE_TAP_MS;
    this.lastClick = now;
    if (quickSecondTap) {
      // A recording this short would be empty anyway, so nothing is lost.
      void this.exit();
      return;
    }
    if (this.mode === 'listening') void this.finishListening();
    else if (this.mode === 'idle') void this.startListening('tap');
  }

  private listeningText(): string {
    return LISTENING_TEXT[this.listenKind];
  }

  /** The app was opened from the glasses menu: listen right away, no hold needed. */
  listenOnLaunch(): void {
    if (this.mode !== 'idle') return;
    void this.startListening('auto');
  }

  private async startListening(kind: ListenKind): Promise<void> {
    if (this.mode === 'listening') {
      if (this.listenKind === 'auto' && kind !== 'auto') {
        // The user took over an automatic recording; from here it is an ordinary one.
        this.stopListenTimer();
        this.listenTimer = setTimeout(() => void this.finishListening(), MAX_LISTEN_MS);
      }
      this.listenKind = kind;
      return;
    }
    this.cancelBusy(); // holding the ring while an answer streams starts a new question
    const token = ++this.seq;
    this.mode = 'listening';
    this.listenKind = kind;
    this.micLive = false;
    this.frames = [];
    this.frameBytes = 0;
    this.view.show(kind === 'hold' ? 'Starting mic...\nKeep holding.' : 'Starting mic...');
    this.listenTimer = setTimeout(
      () => void (this.listenKind === 'auto' ? this.dropListening() : this.finishListening()),
      kind === 'auto' ? AUTO_LISTEN_MS : MAX_LISTEN_MS,
    );

    let micOpen = false;
    try {
      debugLog('mic open ->');
      micOpen = await this.bridge.audioControl(true, this.micSource);
      debugLog('mic open <-', micOpen);
    } catch (err) {
      debugLog('mic open failed', err);
      micOpen = false;
    }
    const stillThisRecording = token === this.seq && this.mode === 'listening';
    if (micOpen && !stillThisRecording) {
      // Released or cancelled before the mic finished opening: make sure it ends up off.
      void this.bridge.audioControl(false).catch(() => false);
    } else if (!micOpen && stillThisRecording) {
      this.stopListenTimer();
      this.mode = 'idle';
      this.view.show(
        this.micSource === AudioInputSource.Phone
          ? "Couldn't open the phone mic. Check the Even app's microphone permission, or switch to the glasses mic in Settings."
          : "Couldn't open the glasses mic. Try again.",
      );
    }
  }

  private async finishListening(): Promise<void> {
    if (this.mode !== 'listening') return;
    this.stopListenTimer();
    this.mode = 'busy';
    const token = ++this.seq;
    const frames = this.frames;
    const bytes = this.frameBytes;
    this.frames = [];
    this.frameBytes = 0;
    void this.bridge.audioControl(false).catch(() => false);
    debugLog('recorded', frames.length, 'frames,', Math.round(pcmDurationMs(bytes)), 'ms');

    if (pcmDurationMs(bytes) < MIN_SPEECH_MS) {
      this.mode = 'idle';
      this.view.show("Didn't hear anything.\nHold the ring, speak, then let go.");
      return;
    }
    const level = pcmLevel(frames);
    debugLog('level', level);
    if (level < this.silenceLevel) {
      this.mode = 'idle';
      this.view.show("Didn't hear anything (the mic picked up only silence).\nHold the ring, wait for 'speak now', then talk.");
      return;
    }
    const micName = this.micSource === AudioInputSource.Phone ? 'phone mic' : 'glasses mic';
    const heard = `heard ${(pcmDurationMs(bytes) / 1000).toFixed(1)} s, ${micName} ${Math.min(100, Math.round((level / LOUD_LEVEL) * 100))}%`;

    const controller = new AbortController();
    this.abort = controller;
    try {
      const backend = this.getBackend();
      this.view.show('Transcribing...');
      const question = await backend.transcribe(pcmToWav(frames), controller.signal);
      if (token !== this.seq) return;
      if (!question) {
        this.view.show("Couldn't make out any words. Try again.");
        return;
      }

      // Brief (answer only) unless the user asks for the working or the problem obviously
      // needs it. Clear words settle the asking here; otherwise Claude judges (wants_steps).
      const steer = steering(question);
      const effort = effortFor(question, steer, this.lastEffort);
      debugLog('steering', steer, 'effort', effort);
      const header = questionHeader(question);
      this.view.show(`${header}\nThinking...`);
      if (this.history.length >= MAX_HISTORY_MESSAGES) this.history = this.freshHistory();
      const messages: ChatMessage[] = [...this.history, questionMessage(question, steer)];

      let partial: Answer | null = null;
      const reply = await backend.ask(messages, {
        effort,
        signal: controller.signal,
        onText: (snapshot) => {
          if (token !== this.seq) return;
          partial = parsePartialAnswer(snapshot) ?? partial;
          const lines = partial ? formatAnswer(partial, decideMode(steer, partial)) : '';
          // A chart answer is laid out for the chart from the start, so the text
          // doesn't jump sideways when the picture arrives at the end.
          if (lines) this.view.show(`${header}\n${lines}`, { keepPage: true, chart: partial?.chart ? 'pending' : undefined });
        },
      });
      if (token !== this.seq) return;

      const answerJson = replyText(reply);
      this.history = [...messages, { role: 'assistant', content: historyContent(reply.content) }];
      this.lastExchange = { question: messages[messages.length - 1], answerJson };
      this.lastEffort = effort;
      const parsed = parseAnswer(answerJson);
      let shown = formatAnswer(parsed, decideMode(steer, parsed)) || 'A: (no answer)';
      if (wasCutOff(reply)) shown += '\n(Cut off. Ask again.)';
      let tiles: ChartTiles | undefined;
      if (parsed.chart) {
        try {
          tiles = await this.renderChart(parsed.chart);
        } catch (err) {
          debugLog('chart failed', err); // the answer still shows, full width
        }
        if (token !== this.seq) return;
      }
      this.view.show(`${header}\n${shown}`, { keepPage: true, chart: tiles });
      this.log({
        kind: 'ask',
        title: question,
        body: shown,
        at: new Date(),
        detail: tiles ? `${heard}, graph shown on the glasses` : heard,
      });
    } catch (err) {
      this.fail(err, token);
    } finally {
      if (token === this.seq) {
        this.mode = 'idle';
        this.abort = null;
      }
    }
  }

  private async translate(source: 'camera' | 'album'): Promise<void> {
    this.cancelAll();
    const token = ++this.seq;
    this.mode = 'busy';
    const controller = new AbortController();
    this.abort = controller;
    try {
      this.view.show(source === 'camera' ? 'Take the photo on your phone.' : 'Pick a photo on your phone.');
      const asset =
        source === 'camera' ? await this.bridge.captureImageFromCamera() : await this.bridge.pickImageFromAlbum();
      if (token !== this.seq) return;
      if (!asset) {
        this.view.show(`No photo.\n\n${IDLE_TEXT}`);
        return;
      }
      this.view.show('Reading the photo...');
      const image = await this.prepare(asset);
      const backend = this.getBackend();
      const text = await backend.translate(
        image,
        (snapshot) => {
          if (token === this.seq) this.view.show(snapshot, { keepPage: true });
        },
        controller.signal,
      );
      if (token !== this.seq) return;
      const result = text || 'No text found in the photo.';
      this.view.show(result, { keepPage: true });
      this.log({ kind: 'translate', title: 'Photo translation', body: result, at: new Date() });
    } catch (err) {
      this.fail(err, token);
    } finally {
      if (token === this.seq) {
        this.mode = 'idle';
        this.abort = null;
      }
    }
  }

  private async onMenu(itemID: number): Promise<void> {
    switch (itemID) {
      case MENU.newChat:
        this.cancelAll();
        this.history = [];
        this.lastExchange = null;
        this.lastEffort = undefined;
        this.view.show(`New chat.\n${IDLE_TEXT}`);
        break;
      case MENU.photo:
        await this.translate('camera');
        break;
      case MENU.album:
        await this.translate('album');
        break;
      case MENU.exit:
        this.cancelAll();
        await this.bridge.shutDownPageContainer(0);
        break;
      default:
        break;
    }
  }

  /**
   * The history to continue with once it gets long. It starts over (earlier turns
   * are never edited, which would invalidate Claude's thinking blocks), seeded
   * with the latest question and answer as plain text so follow-ups still work.
   */
  private freshHistory(): ChatMessage[] {
    if (!this.lastExchange) return [];
    return [this.lastExchange.question, { role: 'assistant', content: this.lastExchange.answerJson }];
  }

  private fail(err: unknown, token: number): void {
    if (token !== this.seq || isAbort(err)) return;
    const message = describeError(err);
    this.view.show(message);
    this.log({ kind: 'error', title: 'Error', body: message, at: new Date() });
  }

  // An automatic recording nobody sent is dropped, not transcribed.
  private dropListening(): void {
    if (this.mode !== 'listening') return;
    this.cancelAll();
    this.view.show(`Didn't hear anything.\n${IDLE_TEXT}`);
  }

  // Double-tap: stop whatever is going on and ask the system's exit question.
  private async exit(): Promise<void> {
    const now = this.now();
    if (now - this.lastExit < EXIT_DEBOUNCE_MS) return;
    this.lastExit = now;
    const wasListening = this.mode === 'listening';
    this.cancelAll();
    if (wasListening) this.view.show(IDLE_TEXT);
    let ok = false;
    try {
      ok = await this.bridge.shutDownPageContainer(1);
    } catch (err) {
      debugLog('exit failed', err);
    }
    if (!ok) {
      this.view.show(`Couldn't exit. Use Exit in the glasses menu.\n${IDLE_TEXT}`);
      this.log({ kind: 'error', title: 'Exit', body: 'The Even app refused the exit request from the double-tap.', at: new Date() });
    }
  }

  private stopListenTimer(): void {
    if (this.listenTimer !== undefined) clearTimeout(this.listenTimer);
    this.listenTimer = undefined;
  }

  private cancelBusy(): void {
    this.abort?.abort();
    this.abort = null;
    if (this.mode === 'busy') this.mode = 'idle';
    this.seq++;
  }

  /** Stop everything: recording, in-flight requests, pending updates. */
  cancelAll(): void {
    if (this.mode === 'listening') {
      this.stopListenTimer();
      this.frames = [];
      this.frameBytes = 0;
      void this.bridge.audioControl(false).catch(() => false);
    }
    this.cancelBusy();
    this.mode = 'idle';
  }
}
