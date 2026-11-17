// Charts on the glasses. Claude describes a picture (a function sampled into
// points, or a few bars) and the app draws it. The glasses can't draw pixels
// directly: they show images, each at most 288x144 px, in 16 levels of green.
// So the chart is drawn on a 288x288 canvas and sent as two stacked PNG tiles;
// the phone-side SDK turns the PNGs into 4-bit grey.

export type ChartKind = 'line' | 'bar';

export interface Series {
  label: string;
  points: [number, number][];
}

export interface Bar {
  label: string;
  value: number;
}

export interface Chart {
  kind: ChartKind;
  title: string;
  xLabel: string;
  yLabel: string;
  series: Series[];
  bars: Bar[];
}

/** PNG bytes for each tile, top to bottom. */
export type ChartTiles = Uint8Array[];

export const CHART_W = 288;
export const CHART_H = 288;
export const TILE_H = 144; // the biggest image the glasses accept is 288x144
export const TILE_COUNT = CHART_H / TILE_H;

const MAX_SERIES = 3;
const MAX_BARS = 8;

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Validate Claude's "chart" object; null when there is nothing to draw. */
export function asChart(value: unknown): Chart | null {
  if (!value || typeof value !== 'object') return null;
  const r = value as Record<string, unknown>;
  const kind = r.kind;
  if (kind !== 'line' && kind !== 'bar') return null;
  const series: Series[] = [];
  if (Array.isArray(r.series)) {
    for (const s of r.series.slice(0, MAX_SERIES)) {
      if (!s || typeof s !== 'object') continue;
      const rec = s as Record<string, unknown>;
      const points = Array.isArray(rec.points)
        ? rec.points.filter(
            (p): p is [number, number] => Array.isArray(p) && p.length === 2 && isNum(p[0]) && isNum(p[1]),
          )
        : [];
      if (points.length >= 2) series.push({ label: str(rec.label), points });
    }
  }
  const bars: Bar[] = [];
  if (Array.isArray(r.bars)) {
    for (const b of r.bars.slice(0, MAX_BARS)) {
      if (!b || typeof b !== 'object') continue;
      const rec = b as Record<string, unknown>;
      const value = rec.value;
      if (isNum(value)) bars.push({ label: str(rec.label), value });
    }
  }
  if (kind === 'line' && !series.length) return null;
  if (kind === 'bar' && !bars.length) return null;
  return { kind, title: str(r.title), xLabel: str(r.x_label), yLabel: str(r.y_label), series, bars };
}

// ---------------------------------------------------------------------------
// Axis math (pure, tested without a canvas).

export interface Scale {
  min: number;
  max: number;
  ticks: number[];
}

const round = (v: number) => Math.round(v * 1e9) / 1e9; // drop float noise like 0.30000000000000004

// 1, 2 or 5 times a power of ten, close to `raw`.
function niceStep(raw: number): number {
  const mag = 10 ** Math.floor(Math.log10(raw));
  const r = raw / mag;
  return (r < 1.5 ? 1 : r < 3 ? 2 : r < 7 ? 5 : 10) * mag;
}

/** A round-numbered axis covering [lo, hi] with about `maxTicks` ticks. */
export function niceScale(lo: number, hi: number, maxTicks = 5): Scale {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { min: 0, max: 1, ticks: [0, 1] };
  if (lo > hi) [lo, hi] = [hi, lo];
  if (lo === hi) {
    lo -= 1;
    hi += 1;
  }
  const step = niceStep((hi - lo) / Math.max(1, maxTicks - 1));
  const min = round(Math.floor(lo / step) * step);
  const max = round(Math.ceil(hi / step) * step);
  const ticks: number[] = [];
  for (let v = min; v <= max + step / 2; v += step) ticks.push(round(v));
  return { min, max, ticks };
}

/** Short axis number: 2, 0.5, -3, 1200, 1e7. */
export function formatTick(v: number): string {
  if (v === 0) return '0';
  const abs = Math.abs(v);
  if (abs >= 1e6 || abs < 1e-3) return v.toExponential(0).replace('e+', 'e');
  const fixed = abs >= 100 ? v.toFixed(0) : abs >= 10 ? v.toFixed(1) : v.toFixed(2);
  return fixed.includes('.') ? fixed.replace(/0+$/, '').replace(/\.$/, '') : fixed;
}

// The y range to show. A few runaway values (a curve racing up an asymptote)
// would flatten everything else, so they are left out of the range and clipped.
function yRange(values: number[]): [number, number] {
  const sorted = [...values].sort((a, b) => a - b);
  const lo = sorted[0];
  const hi = sorted[sorted.length - 1];
  if (sorted.length < 10) return [lo, hi];
  const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)))];
  const [a, b] = [at(0.03), at(0.97)];
  return b - a < 0.5 * (hi - lo) ? [a, b] : [lo, hi];
}

export interface Frame {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Plot {
  frame: Frame;
  x: Scale;
  y: Scale;
}

const FONT = '13px sans-serif';
const TITLE_FONT = 'bold 15px sans-serif';
const CHAR_W = 7; // about, at 13 px

function frameFor(chart: Chart, y: Scale, w: number, h: number): Frame {
  const labelChars = Math.max(...y.ticks.map((t) => formatTick(t).length));
  return {
    left: 6 + CHAR_W * labelChars + 6,
    top: chart.title ? 26 : 12,
    right: w - 14,
    bottom: h - 20,
  };
}

/** Where a line chart's axes and plot area go. */
export function planLine(chart: Chart, w = CHART_W, h = CHART_H): Plot {
  const xs = chart.series.flatMap((s) => s.points.map((p) => p[0]));
  const [yLo, yHi] = yRange(chart.series.flatMap((s) => s.points.map((p) => p[1])));
  const x = niceScale(Math.min(...xs), Math.max(...xs), 6);
  const y = niceScale(yLo, yHi, 5);
  return { frame: frameFor(chart, y, w, h), x, y };
}

/** Where a bar chart's axis and plot area go (x is categorical; its scale is unused). */
export function planBars(chart: Chart, w = CHART_W, h = CHART_H): Plot {
  const values = chart.bars.map((b) => b.value);
  const y = niceScale(Math.min(0, ...values), Math.max(0, ...values), 5);
  const frame = frameFor(chart, y, w, h);
  frame.top += 16; // room for the value written above the tallest bar
  return { frame, x: { min: 0, max: 1, ticks: [] }, y };
}

// ---------------------------------------------------------------------------
// Drawing, on the subset of a 2D canvas context that is used (so tests can
// record calls without a canvas).

export interface DrawContext {
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  fillRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  stroke(): void;
  setLineDash(segments: number[]): void;
  fillText(text: string, x: number, y: number): void;
  measureText(text: string): { width: number };
}

// Greys only: the glasses tint everything green and keep 16 levels.
const INK = {
  background: '#000000',
  grid: '#383838',
  axis: '#9a9a9a',
  text: '#dcdcdc',
  series: ['#ffffff', '#b4b4b4', '#787878'],
};
const DASHES: number[][] = [[], [6, 4], [2, 3]];

function line(ctx: DrawContext, x1: number, y1: number, x2: number, y2: number): void {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

// Shorten text with "…" until it fits in `max` px.
function fitText(ctx: DrawContext, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > max) cut = cut.slice(0, -1);
  return `${cut}…`;
}

function drawTitle(ctx: DrawContext, title: string): void {
  if (!title) return;
  ctx.font = TITLE_FONT;
  ctx.fillStyle = INK.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(title, 6, 5);
}

function drawYAxis(ctx: DrawContext, f: Frame, y: Scale, py: (v: number) => number): void {
  ctx.font = FONT;
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  ctx.strokeStyle = INK.grid;
  for (const t of y.ticks) line(ctx, f.left, py(t), f.right, py(t));
  ctx.fillStyle = INK.text;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (const t of y.ticks) ctx.fillText(formatTick(t), f.left - 4, py(t));
}

function drawLines(ctx: DrawContext, chart: Chart, w: number, h: number): void {
  const { frame: f, x, y } = planLine(chart, w, h);
  const px = (v: number) => f.left + ((v - x.min) / (x.max - x.min)) * (f.right - f.left);
  const py = (v: number) => f.bottom - ((v - y.min) / (y.max - y.min)) * (f.bottom - f.top);

  drawTitle(ctx, chart.title);
  drawYAxis(ctx, f, y, py);
  ctx.strokeStyle = INK.grid;
  for (const t of x.ticks) line(ctx, px(t), f.top, px(t), f.bottom);
  ctx.fillStyle = INK.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (const t of x.ticks) ctx.fillText(formatTick(t), px(t), f.bottom + 4);

  // Axes through zero when zero is in view, otherwise along the edges.
  const x0 = x.min <= 0 && 0 <= x.max ? px(0) : f.left;
  const y0 = y.min <= 0 && 0 <= y.max ? py(0) : f.bottom;
  ctx.strokeStyle = INK.axis;
  line(ctx, f.left, y0, f.right, y0);
  line(ctx, x0, f.top, x0, f.bottom);
  if (chart.xLabel) {
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(chart.xLabel, f.right - 2, y0 - 3);
  }
  if (chart.yLabel) {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(chart.yLabel, x0 + 4, f.top + 2);
  }

  chart.series.forEach((s, i) => {
    const style = Math.min(i, INK.series.length - 1);
    ctx.strokeStyle = INK.series[style];
    ctx.lineWidth = i === 0 ? 2.5 : 2;
    ctx.setLineDash(DASHES[style]);
    ctx.beginPath();
    let pen = false; // lifted while points are outside the clipped y range
    for (const [vx, vy] of s.points) {
      if (vy < y.min || vy > y.max) {
        pen = false;
        continue;
      }
      if (pen) ctx.lineTo(px(vx), py(vy));
      else ctx.moveTo(px(vx), py(vy));
      pen = true;
    }
    ctx.stroke();
  });
  ctx.setLineDash([]);

  // A legend only when there are several curves to tell apart.
  const labeled = chart.series.filter((s) => s.label);
  if (chart.series.length > 1 && labeled.length) {
    ctx.font = FONT;
    const width = Math.max(...labeled.map((s) => ctx.measureText(s.label).width)) + 24;
    const left = f.right - width - 4;
    const top = f.top + 4;
    ctx.fillStyle = INK.background;
    ctx.fillRect(left, top, width, 15 * labeled.length + 4);
    labeled.forEach((s, row) => {
      const i = chart.series.indexOf(s);
      const style = Math.min(i, INK.series.length - 1);
      const cy = top + 2 + 15 * row + 7;
      ctx.strokeStyle = INK.series[style];
      ctx.lineWidth = 2;
      ctx.setLineDash(DASHES[style]);
      line(ctx, left + 2, cy, left + 18, cy);
      ctx.fillStyle = INK.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(s.label, left + 22, cy);
    });
    ctx.setLineDash([]);
  }
}

function drawBars(ctx: DrawContext, chart: Chart, w: number, h: number): void {
  const { frame: f, y } = planBars(chart, w, h);
  const py = (v: number) => f.bottom - ((v - y.min) / (y.max - y.min)) * (f.bottom - f.top);

  drawTitle(ctx, chart.title);
  drawYAxis(ctx, f, y, py);
  ctx.strokeStyle = INK.axis;
  line(ctx, f.left, py(0), f.right, py(0));
  if (chart.yLabel) {
    ctx.fillStyle = INK.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(chart.yLabel, f.left + 2, f.top - 2);
  }

  const slot = (f.right - f.left) / chart.bars.length;
  const barW = Math.min(slot * 0.6, 48);
  chart.bars.forEach((b, i) => {
    const cx = f.left + slot * (i + 0.5);
    const top = py(Math.max(b.value, 0));
    const bottom = py(Math.min(b.value, 0));
    ctx.fillStyle = INK.series[0];
    ctx.fillRect(cx - barW / 2, top, barW, Math.max(1, bottom - top));
    ctx.fillStyle = INK.text;
    ctx.textAlign = 'center';
    ctx.font = FONT;
    if (b.value >= 0) {
      ctx.textBaseline = 'bottom';
      ctx.fillText(formatTick(b.value), cx, top - 2);
    } else {
      ctx.textBaseline = 'top';
      ctx.fillText(formatTick(b.value), cx, bottom + 2);
    }
    ctx.textBaseline = 'top';
    ctx.fillText(fitText(ctx, b.label, slot - 4), cx, f.bottom + 4);
  });
}

/** Draw the whole chart, black background included, onto a w x h context. */
export function drawChart(ctx: DrawContext, chart: Chart, w = CHART_W, h = CHART_H): void {
  ctx.fillStyle = INK.background;
  ctx.fillRect(0, 0, w, h);
  if (chart.kind === 'bar') drawBars(ctx, chart, w, h);
  else drawLines(ctx, chart, w, h);
}

// ---------------------------------------------------------------------------
// Rendering to PNG tiles (needs a browser canvas; the app runs in a WebView).

async function pngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (blob) return new Uint8Array(await blob.arrayBuffer());
  // Older WebViews without toBlob.
  const base64 = canvas.toDataURL('image/png').split(',')[1] ?? '';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Draw the chart and cut it into the PNG tiles the glasses can take. */
export async function renderChartTiles(chart: Chart): Promise<ChartTiles> {
  const canvas = document.createElement('canvas');
  canvas.width = CHART_W;
  canvas.height = CHART_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No 2D canvas available');
  drawChart(ctx, chart, CHART_W, CHART_H);
  const tiles: ChartTiles = [];
  for (let i = 0; i < TILE_COUNT; i++) {
    const tile = document.createElement('canvas');
    tile.width = CHART_W;
    tile.height = TILE_H;
    const tctx = tile.getContext('2d');
    if (!tctx) throw new Error('No 2D canvas available');
    tctx.drawImage(canvas, 0, -i * TILE_H);
    tiles.push(await pngBytes(tile));
  }
  return tiles;
}
