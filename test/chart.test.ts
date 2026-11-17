import { describe, expect, it } from 'vitest';
import {
  asChart,
  CHART_H,
  CHART_W,
  drawChart,
  formatTick,
  niceScale,
  planBars,
  planLine,
  type Chart,
  type DrawContext,
} from '../src/chart';

const parabola = (): Chart => ({
  kind: 'line',
  title: 'y = x²',
  xLabel: 'x',
  yLabel: 'y',
  series: [{ label: '', points: Array.from({ length: 61 }, (_, i) => [-3 + i * 0.1, (-3 + i * 0.1) ** 2] as [number, number]) }],
  bars: [],
});

// A fake 2D context that records every call and property write.
function recorder() {
  const calls: { op: string; args: unknown[] }[] = [];
  const ctx = new Proxy({} as DrawContext, {
    get(_target, prop) {
      if (prop === 'measureText') return (text: string) => ({ width: 7 * text.length });
      return (...args: unknown[]) => {
        calls.push({ op: String(prop), args });
      };
    },
    set(_target, prop, value) {
      calls.push({ op: `set ${String(prop)}`, args: [value] });
      return true;
    },
  });
  const ops = (name: string) => calls.filter((c) => c.op === name);
  return { ctx, calls, ops };
}

describe('asChart', () => {
  it('keeps a line chart and drops malformed points', () => {
    const chart = asChart({
      kind: 'line',
      title: ' y = x² ',
      x_label: 'x',
      y_label: '',
      series: [{ label: 'a', points: [[0, 0], [1, 1], [2], ['2', 4], [3, null], [4, 16]] }],
      bars: [],
    });
    expect(chart).toEqual({
      kind: 'line',
      title: 'y = x²',
      xLabel: 'x',
      yLabel: '',
      series: [{ label: 'a', points: [[0, 0], [1, 1], [4, 16]] }],
      bars: [],
    });
  });

  it('is null for "none", for nothing usable, and for junk', () => {
    expect(asChart({ kind: 'none', title: '', x_label: '', y_label: '', series: [], bars: [] })).toBeNull();
    expect(asChart({ kind: 'line', series: [{ label: '', points: [[1, 2]] }] })).toBeNull(); // one point is no curve
    expect(asChart({ kind: 'bar', bars: [{ label: 'a', value: 'x' }] })).toBeNull();
    expect(asChart('nope')).toBeNull();
    expect(asChart(null)).toBeNull();
  });

  it('caps the number of curves and bars', () => {
    const series = Array.from({ length: 5 }, (_, i) => ({ label: `s${i}`, points: [[0, i], [1, i]] }));
    expect(asChart({ kind: 'line', series })!.series).toHaveLength(3);
    const bars = Array.from({ length: 12 }, (_, i) => ({ label: `b${i}`, value: i }));
    expect(asChart({ kind: 'bar', bars })!.bars).toHaveLength(8);
  });
});

describe('axis math', () => {
  it('picks round ticks that cover the data', () => {
    expect(niceScale(0, 9)).toEqual({ min: 0, max: 10, ticks: [0, 2, 4, 6, 8, 10] });
    expect(niceScale(-3, 3, 6)).toEqual({ min: -3, max: 3, ticks: [-3, -2, -1, 0, 1, 2, 3] });
    expect(niceScale(5, 5)).toEqual({ min: 4, max: 6, ticks: [4, 4.5, 5, 5.5, 6] });
    expect(niceScale(0.1, 0.3).ticks).toEqual([0.1, 0.15, 0.2, 0.25, 0.3]);
  });

  it('writes short axis numbers', () => {
    expect([0, 2, 0.5, -3, 100, 1234, 0.25, 12.5, 1e7].map(formatTick)).toEqual([
      '0',
      '2',
      '0.5',
      '-3',
      '100',
      '1234',
      '0.25',
      '12.5',
      '1e7',
    ]);
  });

  it('keeps the plot inside the picture and the axes over the data', () => {
    const { frame, x, y } = planLine(parabola());
    expect(frame.left).toBeGreaterThan(0);
    expect(frame.top).toBeGreaterThan(0);
    expect(frame.right).toBeLessThanOrEqual(CHART_W);
    expect(frame.bottom).toBeLessThanOrEqual(CHART_H);
    expect(x.min).toBeLessThanOrEqual(-3);
    expect(x.max).toBeGreaterThanOrEqual(3);
    expect(y.min).toBeLessThanOrEqual(0);
    expect(y.max).toBeGreaterThanOrEqual(9);
  });

  it('does not let a few runaway values (an asymptote) flatten the curve', () => {
    const points = Array.from({ length: 60 }, (_, i) => [0.05 + i * 0.05, 1 / (0.05 + i * 0.05)] as [number, number]);
    const { y } = planLine({ kind: 'line', title: '', xLabel: '', yLabel: '', series: [{ label: '', points }], bars: [] });
    expect(y.max).toBeLessThan(20); // 1/0.05 = 20 is left out of the range
  });

  it('bar charts always include zero', () => {
    const chart: Chart = { kind: 'bar', title: '', xLabel: '', yLabel: '', series: [], bars: [{ label: 'a', value: 30 }, { label: 'b', value: 55 }] };
    expect(planBars(chart).y.min).toBe(0);
  });
});

describe('drawChart', () => {
  const within = (x: number, y: number) => x >= -1 && x <= CHART_W + 1 && y >= -1 && y <= CHART_H + 1;

  it('draws the curve through every point, the title, and tick labels, all inside the picture', () => {
    const { ctx, ops, calls } = recorder();
    drawChart(ctx, parabola());
    expect(ops('fillRect')[0].args).toEqual([0, 0, CHART_W, CHART_H]); // black background first
    expect(ops('fillText').map((c) => c.args[0])).toContain('y = x²');
    expect(ops('fillText').map((c) => c.args[0])).toEqual(expect.arrayContaining(['-3', '0', '3']));
    // The last path is the curve: 61 points, one moveTo then lineTo for the rest.
    const lastPath = calls.lastIndexOf(calls.filter((c) => c.op === 'beginPath').at(-1)!);
    const curve = calls.slice(lastPath).filter((c) => c.op === 'moveTo' || c.op === 'lineTo');
    expect(curve.filter((c) => c.op === 'moveTo')).toHaveLength(1);
    expect(curve.filter((c) => c.op === 'lineTo')).toHaveLength(60);
    for (const c of [...ops('moveTo'), ...ops('lineTo'), ...ops('fillText')]) {
      const [x, y] = c.op === 'fillText' ? [c.args[1] as number, c.args[2] as number] : (c.args as number[]);
      expect(within(x, y)).toBe(true);
    }
  });

  it('lifts the pen across a gap instead of drawing through it', () => {
    const points = Array.from({ length: 60 }, (_, i) => [0.05 + i * 0.05, 1 / (0.05 + i * 0.05)] as [number, number]);
    const { ctx, calls } = recorder();
    drawChart(ctx, { kind: 'line', title: '', xLabel: '', yLabel: '', series: [{ label: '', points }], bars: [] });
    const lastPath = calls.lastIndexOf(calls.filter((c) => c.op === 'beginPath').at(-1)!);
    const curve = calls.slice(lastPath).filter((c) => c.op === 'moveTo' || c.op === 'lineTo');
    expect(curve.length).toBeLessThan(60); // the clipped points near the asymptote are skipped
  });

  it('draws one bar per value with its number above and its name below', () => {
    const { ctx, ops } = recorder();
    drawChart(ctx, {
      kind: 'bar',
      title: 'Population',
      xLabel: '',
      yLabel: 'millions',
      series: [],
      bars: [
        { label: 'Tokyo', value: 14 },
        { label: 'Osaka', value: 2.7 },
        { label: 'A very long city name', value: 1.5 },
      ],
    });
    expect(ops('fillRect')).toHaveLength(1 + 3);
    const texts = ops('fillText').map((c) => c.args[0] as string);
    expect(texts).toEqual(expect.arrayContaining(['Population', 'millions', '14', '2.7', '1.5', 'Tokyo', 'Osaka']));
    expect(texts.some((t) => t.endsWith('…'))).toBe(true); // the long name is shortened to its slot
  });

  it('adds a legend only when there are several named curves', () => {
    const two: Chart = {
      ...parabola(),
      series: [
        { label: 'x²', points: [[0, 0], [1, 1], [2, 4]] },
        { label: '2x', points: [[0, 0], [1, 2], [2, 4]] },
      ],
    };
    const { ctx, ops } = recorder();
    drawChart(ctx, two);
    const texts = ops('fillText').map((c) => c.args[0]);
    expect(texts).toEqual(expect.arrayContaining(['x²', '2x']));
    const one = recorder();
    drawChart(one.ctx, { ...parabola(), series: [{ label: 'x²', points: [[0, 0], [1, 1]] }] });
    expect(one.ops('fillText').map((c) => c.args[0])).not.toContain('x²');
  });
});
