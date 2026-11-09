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
import { questionHeader } from './display';
import { debugLog, type MenuItem } from './glasses';
import { prepareImage } from './image';
import { effortFor, steering, type Effort } from './modes';
import { SttError } from './stt';
import { pcmDurationMs, pcmToWav } from './wav';

export type AppBridge = Pick<
  EvenAppBridge,
  'audioControl' | 'captureImageFromCamera' | 'pickImageFromAlbum' | 'shutDownPageContainer'
>;

export interface View {
  show(text: string, opts?: { keepPage?: boolean }): void;
  nextPage(): boolean;
  prevPage(): boolean;
}

export interface LogEntry {
  kind: 'ask' | 'translate' | 'error';
  title: string;
  body: string;
  at: Date;
}

export const MENU = { newChat: 1, photo: 2, album: 3, exit: 4 } as const;
export const MENU_ITEMS: readonly MenuItem[] = [
  { id: MENU.newChat, name: 'New chat' },
  { id: MENU.photo, name: 'Translate photo' },
  { id: MENU.album, name: 'Translate saved photo' },
  { id: MENU.exit, name: 'Exit' },
];

export const IDLE_TEXT = 'Ready.\nHold the ring and ask anything, then let go.\nOr tap once to start and tap again to send.';

const MIN_SPEECH_MS = 400;
const MAX_LISTEN_MS = 45_000;
// Some inputs send a tap right after a long press ends; ignore it.
const CLICK_AFTER_HOLD_MS = 700;
// Follow-up questions see the earlier ones. The history is only ever appended
// to (editing it would invalidate Claude's thinking blocks), so after this
// many messages it starts over as a new chat.
const MAX_HISTORY_MESSAGES = 40;

type Mode = 'idle' | 'listening' | 'busy';

function describeError(err: unknown): string {
  if (err instanceof MissingKeyError || err instanceof SttError) return err.message;
  const claude = describeClaudeError(err);
  if (claude) return claude;
  return err instanceof Error ? err.message : String(err);
}

export class AssistantApp {
  private mode: Mode = 'idle';
  private listenKind: 'hold' | 'tap' = 'hold';
  private micLive = false; // first audio frame has arrived for this recording
  private frames: Uint8Array[] = [];
  private frameBytes = 0;
  private listenTimer: ReturnType<typeof setTimeout> | undefined;
  private lastHoldEnd = -Infinity;
  private seq = 0; // bumps on every new action; stale async work checks it and bails
  private abort: AbortController | null = null;
  private history: ChatMessage[] = [];
  // The latest question and the answer's text, kept when the history starts over
  // so a "show me the steps" right after a reset still knows what it refers to.
  private lastExchange: { question: ChatMessage; answerJson: string } | null = null;
  private lastEffort: Effort | undefined; // for follow-ups like "are you sure?"

  constructor(
    private readonly bridge: AppBridge,
    private readonly view: View,
    private readonly getBackend: () => Backend,
    private readonly log: (entry: LogEntry) => void = () => {},
    private readonly prepare: (asset: { base64: string; mimeType: string }) => Promise<PreparedImage> = prepareImage,
    private readonly now: () => number = () => Date.now(),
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
    if (this.now() - this.lastHoldEnd < CLICK_AFTER_HOLD_MS) return;
    if (this.mode === 'listening') void this.finishListening();
    else if (this.mode === 'idle') void this.startListening('tap');
  }

  private listeningText(): string {
    return this.listenKind === 'hold' ? 'Listening - speak now.\nLet go to send.' : 'Listening - speak now.\nTap again to send.';
  }

  private async startListening(kind: 'hold' | 'tap'): Promise<void> {
    if (this.mode === 'listening') {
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
    this.listenTimer = setTimeout(() => void this.finishListening(), MAX_LISTEN_MS);

    let micOpen = false;
    try {
      debugLog('mic open ->');
      micOpen = await this.bridge.audioControl(true, AudioInputSource.Glasses);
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
      this.view.show("Couldn't open the glasses mic. Try again.");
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

      // Brief (answer only) unless the user explicitly asks for the working. Clear
      // words settle it here; otherwise Claude judges by the same rule (wants_steps).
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
          if (lines) this.view.show(`${header}\n${lines}`, { keepPage: true });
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
      this.view.show(`${header}\n${shown}`, { keepPage: true });
      this.log({ kind: 'ask', title: question, body: shown, at: new Date() });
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
