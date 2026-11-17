import { StartUpPageCreateResult } from '@evenrealities/even_hub_sdk';
import { describe, expect, it, vi } from 'vitest';
import { GlassesView } from '../src/glasses';

function fakeBridge(createResult = StartUpPageCreateResult.success) {
  const updates: string[] = [];
  const bridge = {
    createStartUpPageContainer: vi.fn(async () => createResult),
    rebuildPageContainer: vi.fn(async () => true),
    textContainerUpgrade: vi.fn(async (u: { content?: string }) => {
      updates.push(u.content ?? '');
      return true;
    }),
    updateImageRawData: vi.fn(async () => 'success'),
  };
  return { bridge, updates };
}

type Page = {
  containerTotalNum: number;
  textObject: { xPosition: number; width: number; content: string }[];
  imageObject?: { containerID: number; yPosition: number; width: number; height: number }[];
};
const lastRebuild = (bridge: ReturnType<typeof fakeBridge>['bridge']) =>
  (bridge.rebuildPageContainer.mock.calls.at(-1) as unknown[])[0] as Page;
const TILES = [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5, 6])];

const LONG = Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of a long answer that wraps.`).join(' ');
const settle = () => new Promise((resolve) => setTimeout(resolve, 400));

describe('GlassesView', () => {
  it('creates one full-screen text container that receives input, with the menu', async () => {
    const { bridge } = fakeBridge();
    const view = new GlassesView(bridge as never);
    expect(await view.init('Ready.', [{ id: 1, name: 'New chat' }])).toBe(true);
    const page = (bridge.createStartUpPageContainer.mock.calls[0] as unknown[])[0] as {
      containerTotalNum: number;
      textObject: { width: number; height: number; isEventCapture: number; content: string }[];
      menuObject: { menuItems: { itemID: number; itemName: string }[] };
    };
    expect(page.containerTotalNum).toBe(1);
    expect(page.textObject[0]).toMatchObject({ width: 576, height: 288, isEventCapture: 1, content: 'Ready.' });
    expect(page.menuObject.menuItems[0]).toMatchObject({ itemID: 1, itemName: 'New chat' });
  });

  it('replaces an existing page instead of leaving a stale screen when creating fails', async () => {
    const { bridge } = fakeBridge(StartUpPageCreateResult.invalid);
    const view = new GlassesView(bridge as never);
    expect(await view.init('Ready.', [])).toBe(true);
    expect(bridge.rebuildPageContainer).toHaveBeenCalledOnce();
    const rebuilt = (bridge.rebuildPageContainer.mock.calls[0] as unknown[])[0] as { textObject: { content: string }[] };
    expect(rebuilt.textObject[0].content).toBe('Ready.');
  });

  it('pages through long text and stays on the current page when the text grows', async () => {
    const { bridge, updates } = fakeBridge();
    const view = new GlassesView(bridge as never);
    await view.init('Ready.', []);
    view.show(LONG);
    expect(view.pageCount).toBeGreaterThan(1);
    expect(view.nextPage()).toBe(true);
    expect(view.currentPage).toBe(1);
    view.show(`${LONG} More text streamed in.`, { keepPage: true });
    expect(view.currentPage).toBe(1);
    view.show('Short status.');
    expect(view.currentPage).toBe(0);
    await settle();
    expect(updates[updates.length - 1]).toBe('Short status.');
  });

  it('a chart moves the text to the right and sends the two picture tiles, then text-only goes back', async () => {
    const { bridge } = fakeBridge();
    const view = new GlassesView(bridge as never);
    await view.init('Ready.', []);
    view.show('Q: graph x squared\nA: parabola', { chart: TILES });
    await settle();
    const page = lastRebuild(bridge);
    expect(page.containerTotalNum).toBe(3);
    expect(page.textObject[0]).toMatchObject({ xPosition: 296, width: 280, content: 'Q: graph x squared\nA: parabola' });
    expect(page.imageObject).toEqual([
      expect.objectContaining({ containerID: 2, yPosition: 0, width: 288, height: 144 }),
      expect.objectContaining({ containerID: 3, yPosition: 144, width: 288, height: 144 }),
    ]);
    const sent = bridge.updateImageRawData.mock.calls.map((c) => (c as unknown[])[0] as { containerID: number; imageData: Uint8Array });
    expect(sent.map((s) => s.containerID)).toEqual([2, 3]);
    expect(sent.map((s) => s.imageData)).toEqual(TILES);

    view.show('Transcribing...');
    await settle();
    expect(bridge.rebuildPageContainer).toHaveBeenCalledTimes(2);
    expect(lastRebuild(bridge)).toMatchObject({ containerTotalNum: 1, textObject: [{ xPosition: 0, width: 576, content: 'Transcribing...' }] });
    expect(lastRebuild(bridge).imageObject).toBeUndefined();
  });

  it("'pending' lays the screen out for a chart without sending a picture", async () => {
    const { bridge } = fakeBridge();
    const view = new GlassesView(bridge as never);
    await view.init('Ready.', []);
    view.show('Q: graph\nThinking...', { chart: 'pending' });
    await settle();
    expect(lastRebuild(bridge).containerTotalNum).toBe(3);
    expect(bridge.updateImageRawData).not.toHaveBeenCalled();
  });

  it('turning pages beside a chart keeps the layout and never resends the picture', async () => {
    const { bridge, updates } = fakeBridge();
    const view = new GlassesView(bridge as never);
    await view.init('Ready.', []);
    view.show(LONG, { chart: TILES });
    await settle();
    expect(view.pageCount).toBeGreaterThan(1);
    view.nextPage();
    await settle();
    expect(bridge.rebuildPageContainer).toHaveBeenCalledTimes(1);
    expect(bridge.updateImageRawData).toHaveBeenCalledTimes(2);
    expect(updates.at(-1)).toContain('2/');
  });

  it('a page turn queued right behind the picture does not lose the picture', async () => {
    const { bridge } = fakeBridge();
    const view = new GlassesView(bridge as never);
    await view.init('Ready.', []);
    view.show('Streaming...'); // in flight
    view.show(LONG, { chart: TILES }); // queued
    view.nextPage(); // replaces the queued update
    await settle();
    expect(bridge.updateImageRawData).toHaveBeenCalledTimes(2);
  });

  it('text beside a chart wraps to the narrower column', async () => {
    const { bridge } = fakeBridge();
    const view = new GlassesView(bridge as never);
    await view.init('Ready.', []);
    const text = Array.from({ length: 12 }, (_, i) => `Line ${i + 1} is about twenty-six chars.`).join('\n');
    view.show(text);
    const fullWidthPages = view.pageCount;
    view.show(text, { chart: 'pending' });
    expect(view.pageCount).toBeGreaterThan(fullWidthPages);
  });

  it('coalesces a burst of updates instead of sending every one over Bluetooth', async () => {
    const { bridge, updates } = fakeBridge();
    const view = new GlassesView(bridge as never);
    await view.init('Ready.', []);
    for (let i = 1; i <= 30; i++) view.show(`Answer so far: ${'x'.repeat(i)}`);
    await settle();
    expect(updates.length).toBeLessThan(5);
    expect(updates[updates.length - 1]).toBe(`Answer so far: ${'x'.repeat(30)}`);
  });
});
