import {
  CreateStartUpPageContainer,
  MenuContainerProperty,
  MenuItemProperty,
  RebuildPageContainer,
  StartUpPageCreateResult,
  TextContainerProperty,
  TextContainerUpgrade,
  type EvenAppBridge,
} from '@evenrealities/even_hub_sdk';
import { PAD, SCREEN_H, SCREEN_W, paginate, sanitize } from './display';

type ViewBridge = Pick<EvenAppBridge, 'createStartUpPageContainer' | 'rebuildPageContainer' | 'textContainerUpgrade'>;

const MAIN = { containerID: 1, containerName: 'main' } as const;
// Updates travel over Bluetooth; coalesce streaming text so the link isn't flooded.
const MIN_UPDATE_GAP_MS = 120;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Verbose logging with ?debug (or ?mock) in the URL; visible in the simulator console.
const DEBUG = typeof location !== 'undefined' && /[?&](debug|mock)\b/.test(location.search);
export const debugLog = (...args: unknown[]): void => {
  if (DEBUG) console.log('[g2a]', ...args);
};
const preview = (text: string) => JSON.stringify(text.slice(0, 40));

export interface MenuItem {
  id: number;
  name: string;
}

/** One full-screen text container on the glasses, with paging for long text. */
export class GlassesView {
  private pages: string[] = [''];
  private page = 0;
  private pending: string | null = null;
  private sending = false;
  private shown = '';

  constructor(
    private readonly bridge: ViewBridge,
    private readonly onRender?: (content: string) => void,
  ) {}

  async init(text: string, menu: readonly MenuItem[]): Promise<boolean> {
    this.setText(text, false);
    const content = this.pages[0];
    this.onRender?.(content);
    const layout = {
      containerTotalNum: 1,
      textObject: [
        new TextContainerProperty({
          ...MAIN,
          xPosition: 0,
          yPosition: 0,
          width: SCREEN_W,
          height: SCREEN_H,
          paddingLength: PAD,
          borderWidth: 0,
          content,
          isEventCapture: 1,
        }),
      ],
      menuObject: new MenuContainerProperty({
        menuItems: menu.map((item) => new MenuItemProperty({ itemID: item.id, itemName: item.name })),
      }),
    };
    const created = await this.bridge.createStartUpPageContainer(new CreateStartUpPageContainer(layout));
    debugLog('create page ->', created);
    let ok = created === StartUpPageCreateResult.success;
    if (!ok) {
      // The page can already exist, e.g. when the phone page reloads while the app
      // is open. Replace it so the glasses never keep showing a stale screen.
      ok = await this.bridge.rebuildPageContainer(new RebuildPageContainer(layout));
      debugLog('rebuild page ->', ok);
    }
    this.shown = content;
    return ok;
  }

  /** Replace the text. `keepPage` stays on the current page (used while an answer streams in). */
  show(text: string, opts: { keepPage?: boolean } = {}): void {
    this.setText(text, opts.keepPage ?? false);
    this.queue(this.pages[this.page]);
  }

  nextPage(): boolean {
    if (this.page >= this.pages.length - 1) return false;
    this.page++;
    this.queue(this.pages[this.page]);
    return true;
  }

  prevPage(): boolean {
    if (this.page === 0) return false;
    this.page--;
    this.queue(this.pages[this.page]);
    return true;
  }

  get pageCount(): number {
    return this.pages.length;
  }

  get currentPage(): number {
    return this.page;
  }

  private setText(text: string, keepPage: boolean): void {
    this.pages = paginate(sanitize(text));
    this.page = keepPage ? Math.min(this.page, this.pages.length - 1) : 0;
  }

  private queue(content: string): void {
    this.pending = content;
    this.onRender?.(content);
    void this.flush();
  }

  private async flush(): Promise<void> {
    if (this.sending) return;
    this.sending = true;
    try {
      while (this.pending !== null) {
        const content = this.pending;
        this.pending = null;
        if (content === this.shown) continue;
        try {
          debugLog('upgrade ->', preview(content));
          const ok = await this.bridge.textContainerUpgrade(new TextContainerUpgrade({ ...MAIN, content }));
          debugLog('upgrade <-', ok, preview(content));
          if (ok) this.shown = content;
        } catch (err) {
          console.warn('[glasses] text update failed', err);
        }
        await sleep(MIN_UPDATE_GAP_MS);
      }
    } finally {
      this.sending = false;
    }
  }
}
