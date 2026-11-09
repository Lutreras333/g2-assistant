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
  };
  return { bridge, updates };
}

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
