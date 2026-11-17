import {
  CreateStartUpPageContainer,
  ImageContainerProperty,
  ImageRawDataUpdate,
  ImageRawDataUpdateResult,
  MenuContainerProperty,
  MenuItemProperty,
  RebuildPageContainer,
  StartUpPageCreateResult,
  TextContainerProperty,
  TextContainerUpgrade,
  type EvenAppBridge,
} from '@evenrealities/even_hub_sdk';
import { CHART_W, TILE_H, type ChartTiles } from './chart';
import { INNER_W, MAX_LINES, PAD, SCREEN_H, SCREEN_W, paginate, sanitize } from './display';

type ViewBridge = Pick<
  EvenAppBridge,
  'createStartUpPageContainer' | 'rebuildPageContainer' | 'textContainerUpgrade' | 'updateImageRawData'
>;

// Two screen layouts: text across the whole screen, or a chart on the left
// (two stacked image tiles, since one image is at most 288x144) with the text
// beside it. Switching rebuilds the page: image containers exist only from the
// page's creation, and the text-only page has none, so nothing can cover text.
type Layout = 'text' | 'chart';

const MAIN = { containerID: 1, containerName: 'main' } as const;
const CHART_TEXT_X = CHART_W + 8;
const CHART_TEXT_W = SCREEN_W - CHART_TEXT_X;
/** Width available to text beside a chart. */
export const CHART_TEXT_INNER_W = CHART_TEXT_W - 2 * PAD;
const TILE_IDS = [2, 3] as const;
// Updates travel over Bluetooth; coalesce streaming text so the link isn't flooded.
const MIN_UPDATE_GAP_MS = 120;
// The SDK holds the image path for 100 ms per send; give each tile its own slot.
const IMAGE_GAP_MS = 120;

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

interface Pending {
  content: string;
  layout: Layout;
  tiles: ChartTiles | null;
}

/** The glasses screen: a text container with paging, plus a chart beside it when there is one. */
export class GlassesView {
  private pages: string[] = [''];
  private page = 0;
  private pending: Pending | null = null;
  private sending = false;
  private shown = '';
  private layout: Layout = 'text'; // what the glasses show now
  private wanted: Layout = 'text'; // what the current text is laid out for
  private menu: readonly MenuItem[] = [];

  constructor(
    private readonly bridge: ViewBridge,
    private readonly onRender?: (content: string) => void,
  ) {}

  async init(text: string, menu: readonly MenuItem[]): Promise<boolean> {
    this.menu = menu;
    this.setText(text, false, 'text');
    const content = this.pages[0];
    this.onRender?.(content);
    const layout = this.pageLayout('text', content);
    const created = await this.bridge.createStartUpPageContainer(new CreateStartUpPageContainer(layout));
    debugLog('create page ->', created);
    let ok = created === StartUpPageCreateResult.success;
    if (!ok) {
      // The page can already exist, e.g. when the phone page reloads while the app
      // is open. Replace it so the glasses never keep showing a stale screen.
      ok = await this.bridge.rebuildPageContainer(new RebuildPageContainer(layout));
      debugLog('rebuild page ->', ok);
    }
    this.layout = 'text';
    this.shown = content;
    return ok;
  }

  /**
   * Replace the text. `keepPage` stays on the current page (used while an answer
   * streams in). `chart` puts the text beside a chart: the tiles to draw, or
   * 'pending' to lay the screen out for a chart that is still being drawn.
   */
  show(text: string, opts: { keepPage?: boolean; chart?: ChartTiles | 'pending' } = {}): void {
    this.setText(text, opts.keepPage ?? false, opts.chart ? 'chart' : 'text');
    this.queue(this.pages[this.page], Array.isArray(opts.chart) ? opts.chart : null);
  }

  nextPage(): boolean {
    if (this.page >= this.pages.length - 1) return false;
    this.page++;
    this.queue(this.pages[this.page], null);
    return true;
  }

  prevPage(): boolean {
    if (this.page === 0) return false;
    this.page--;
    this.queue(this.pages[this.page], null);
    return true;
  }

  get pageCount(): number {
    return this.pages.length;
  }

  get currentPage(): number {
    return this.page;
  }

  private setText(text: string, keepPage: boolean, layout: Layout): void {
    this.wanted = layout;
    this.pages = paginate(sanitize(text), MAX_LINES, layout === 'chart' ? CHART_TEXT_INNER_W : INNER_W);
    this.page = keepPage ? Math.min(this.page, this.pages.length - 1) : 0;
  }

  private queue(content: string, tiles: ChartTiles | null): void {
    const layout = this.wanted;
    // A page turn queued right behind the picture must not drop the picture.
    const carried = tiles ?? (this.pending?.layout === layout ? this.pending.tiles : null);
    this.pending = { content, layout, tiles: carried };
    this.onRender?.(layout === 'chart' ? `[graph on the left]\n${content}` : content);
    void this.flush();
  }

  private pageLayout(layout: Layout, content: string) {
    const chart = layout === 'chart';
    const textObject = [
      new TextContainerProperty({
        ...MAIN,
        xPosition: chart ? CHART_TEXT_X : 0,
        yPosition: 0,
        width: chart ? CHART_TEXT_W : SCREEN_W,
        height: SCREEN_H,
        paddingLength: PAD,
        borderWidth: 0,
        content,
        isEventCapture: 1,
      }),
    ];
    const imageObject = chart
      ? TILE_IDS.map(
          (containerID, i) =>
            new ImageContainerProperty({
              containerID,
              containerName: `chart-${i}`,
              xPosition: 0,
              yPosition: i * TILE_H,
              width: CHART_W,
              height: TILE_H,
            }),
        )
      : [];
    return {
      containerTotalNum: textObject.length + imageObject.length,
      textObject,
      ...(imageObject.length ? { imageObject } : {}),
      menuObject: new MenuContainerProperty({
        menuItems: this.menu.map((item) => new MenuItemProperty({ itemID: item.id, itemName: item.name })),
      }),
    };
  }

  private async flush(): Promise<void> {
    if (this.sending) return;
    this.sending = true;
    try {
      while (this.pending !== null) {
        const { content, layout, tiles } = this.pending;
        this.pending = null;
        try {
          if (layout !== this.layout) {
            debugLog('rebuild ->', layout, preview(content));
            const ok = await this.bridge.rebuildPageContainer(new RebuildPageContainer(this.pageLayout(layout, content)));
            debugLog('rebuild <-', ok);
            if (ok) {
              this.layout = layout;
              this.shown = content;
            }
          } else if (content !== this.shown) {
            debugLog('upgrade ->', preview(content));
            const ok = await this.bridge.textContainerUpgrade(new TextContainerUpgrade({ ...MAIN, content }));
            debugLog('upgrade <-', ok, preview(content));
            if (ok) this.shown = content;
          }
          if (tiles && this.layout === 'chart') {
            for (let i = 0; i < Math.min(tiles.length, TILE_IDS.length); i++) {
              const result = await this.bridge.updateImageRawData(
                new ImageRawDataUpdate({ containerID: TILE_IDS[i], containerName: `chart-${i}`, imageData: tiles[i] }),
              );
              debugLog('image', i, '<-', result);
              if (!ImageRawDataUpdateResult.isSuccess(result)) console.warn('[glasses] chart tile failed:', result);
              await sleep(IMAGE_GAP_MS);
            }
          }
        } catch (err) {
          console.warn('[glasses] update failed', err);
        }
        await sleep(MIN_UPDATE_GAP_MS);
      }
    } finally {
      this.sending = false;
    }
  }
}
