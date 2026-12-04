// Writes every SVG in docs/img from one definition.
//
//     node docs/img/figures.mjs            rewrite the SVG files
//     node docs/img/figures.mjs --check    exit 1 if a file on disk differs, or
//                                          if README.md no longer states the
//                                          counts the paging figure draws
//
// Each README figure exists in a light and a dark variant. Both come from the
// same drawing function, so their geometry cannot drift: only the palette
// changes. Coordinates are CSS pixels at README width (880), and every color
// is a key of PALETTE.
//
// The paging figure is not drawn by hand. It runs compactCode(), sanitize() and
// paginate() from src/display.ts on the sample program in test/display.test.ts
// and draws the pages they return, so --check also fails when the paging code
// starts giving different pages. That is why this file needs `npm install`
// (Even's font metrics) and Node 22.18 or newer, which imports a .ts file as it
// is. The script adds no dependency of its own.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LINE_H,
  MAX_LINES,
  SCREEN_H,
  SCREEN_W,
  compactCode,
  measureDrawn,
  paginate,
  sanitize,
} from '../../src/display.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');
const SAMPLE_TEST = join(REPO, 'test', 'display.test.ts');

const SANS = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif";
const MONO = "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace";

// GitHub Primer colors, so a figure looks native on either page theme.
// Wires are accent (the question and its answer); ok marks the smaller page count.
const PALETTE = {
  dark: { text: '#e6edf3', muted: '#8b949e', border: '#30363d', panel: '#161b22', accent: '#58a6ff', ok: '#3fb950' },
  light: { text: '#1f2328', muted: '#656d76', border: '#d0d7de', panel: '#f6f8fa', accent: '#0969da', ok: '#1a7f37' },
};
const PAD = 14; // text never sits closer than this to its box edge

const num = (n) => String(Math.round(n * 1000) / 1000);
const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** One SVG drawing on a transparent background. */
class Fig {
  constructor(width, height, theme) {
    this.width = width;
    this.height = height;
    this.pal = PALETTE[theme];
    this.parts = [];
  }

  /** Rounded rectangle, inset by half its stroke so the edge is crisp. */
  box(x, y, w, h, { stroke = 'border', fill = 'panel', weight = 1 } = {}) {
    const paint = fill ? this.pal[fill] : 'none';
    const thick = weight === 1 ? '' : ` stroke-width="${weight}"`;
    this.parts.push(
      `<rect x="${num(x + weight / 2)}" y="${num(y + weight / 2)}" width="${num(w - weight)}" ` +
        `height="${num(h - weight)}" rx="6" fill="${paint}" stroke="${this.pal[stroke]}"${thick}/>`,
    );
  }

  /** One line of text; y is the baseline. */
  text(x, y, s, { size = 13, color = 'text', bold = false, mono = false, anchor = 'start' } = {}) {
    let attrs = `x="${num(x)}" y="${num(y)}" fill="${this.pal[color]}"`;
    if (mono) {
      // file names, field names and counts
      attrs += ` style="font:${bold ? '600 ' : ''}${size}px ${MONO}" xml:space="preserve"`;
    } else {
      attrs += ` font-size="${size}"`;
      if (bold) attrs += ' font-weight="600"';
    }
    if (anchor !== 'start') attrs += ` text-anchor="${anchor}"`;
    this.parts.push(`<text ${attrs}>${escape(s)}</text>`);
  }

  lines(x, y, rows, { step = 18, ...style } = {}) {
    rows.forEach((row, i) => this.text(x, y + i * step, row, style));
  }

  /** A box with a 15px semibold title and 13px lines under it. */
  card(x, y, w, h, title, rows) {
    this.box(x, y, w, h);
    this.text(x + PAD, y + 27, title, { size: 15, bold: true });
    this.lines(x + PAD, y + 47, rows, { color: 'muted' });
  }

  /** Straight connector, horizontal or vertical, with an arrowhead at its end. */
  wire([x0, y0], [x1, y1]) {
    const paint = this.pal.accent;
    const dx = Math.sign(x1 - x0);
    const dy = Math.sign(y1 - y0);
    // The line stops at the head's base, so its square end never shows past the tip.
    const line = `${num(x0)},${num(y0)} ${num(x1 - 6 * dx)},${num(y1 - 6 * dy)}`;
    this.parts.push(`<polyline points="${line}" fill="none" stroke="${paint}" stroke-width="1.5"/>`);
    const bx = x1 - 7 * dx;
    const by = y1 - 7 * dy;
    const tri =
      `${num(x1)},${num(y1)} ${num(bx - 3.5 * dy)},${num(by + 3.5 * dx)} ` +
      `${num(bx + 3.5 * dy)},${num(by - 3.5 * dx)}`;
    this.parts.push(`<polygon points="${tri}" fill="${paint}"/>`);
  }

  rule(x0, x1, y) {
    const at = num(y + 0.5);
    this.parts.push(`<line x1="${num(x0)}" y1="${at}" x2="${num(x1)}" y2="${at}" stroke="${this.pal.border}"/>`);
  }

  svg(title) {
    const head =
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${this.width} ${this.height}" ` +
      `width="${this.width}" height="${this.height}" role="img" style="font:13px ${SANS}">`;
    return `${head}\n<title>${escape(title)}</title>\n${this.parts.join('\n')}\n</svg>\n`;
  }
}

// --------------------------------------------------------------------------- //
// One spoken question, in the order finishListening() in src/app.ts runs it:
// the stage, the file that does it, and what that file does there.
const STAGES = [
  ['Record', 'src/app.ts', 'a silent recording is never sent'],
  ['Transcribe', 'src/wav.ts, src/stt.ts', 'one WAV file out, the question back as text'],
  ['Decide', 'src/modes.ts', 'brief, detailed or left to Claude; how hard to think'],
  ['Ask', 'src/claude.ts', 'question and mode in, a streamed reply out'],
  ['Parse', 'src/answer.ts', 'partial JSON closed and parsed mid-stream'],
  ['Page', 'src/display.ts', `Even's font metrics, ${MAX_LINES} lines to a page`],
  ['Show', 'src/glasses.ts', 'one text container, updates throttled'],
];
const ROW_H = 50;
const ROW_STEP = 62;
const rowY = (name) => 62 + STAGES.findIndex(([stage]) => stage === name) * ROW_STEP;

/** The glasses, the web app on the phone stage by stage, and the two cloud services. */
function flow(f) {
  const heard = rowY('Record');
  const shown = rowY('Show');
  const bottom = shown + ROW_H;

  // Left: the glasses, drawn once. A question leaves them beside Record and its
  // answer comes back beside Show; nothing in between runs on them.
  f.box(0, 0, 176, bottom + 41);
  f.text(PAD, 27, 'G2 glasses', { size: 15, bold: true });
  f.text(PAD, 47, 'run none of this code', { color: 'muted' });
  f.text(PAD, heard + 21, 'Ring or temple', { bold: true });
  f.text(PAD, heard + 39, 'hold, speak, let go', { color: 'muted' });
  f.text(PAD, heard + 65, 'Microphone', { bold: true });
  f.text(PAD, heard + 83, '16 kHz PCM frames', { color: 'muted' });
  f.text(PAD, shown + 21, 'Lens', { bold: true });
  f.lines(PAD, shown + 39, [`${SCREEN_W}x${SCREEN_H} display,`, 'a page at a time'], { color: 'muted' });

  // Center: the web app. Seven stages, top to bottom.
  f.box(248, 0, 384, bottom + 41, { stroke: 'muted', fill: null, weight: 1.5 });
  f.text(264, 27, 'On the phone: this web app', { size: 15, bold: true });
  f.text(264, 47, 'HTML and TypeScript, inside the Even app', { color: 'muted' });
  STAGES.forEach(([name, file, what], i) => {
    const y = 62 + i * ROW_STEP;
    if (i) f.wire([296, y - (ROW_STEP - ROW_H)], [296, y]);
    f.box(264, y, 352, ROW_H);
    f.text(264 + PAD, y + 21, name, { size: 15, bold: true });
    f.text(616 - PAD, y + 21, file, { color: 'muted', mono: true, anchor: 'end' });
    f.text(264 + PAD, y + 39, what, { color: 'muted' });
  });
  f.text(264, bottom + 27, 'Parse, Page and Show repeat as the reply streams in', { color: 'muted' });

  // Right: the two services the phone calls. Out on the upper wire, back on the lower.
  const calls = [
    ['Transcribe', 82, 'Speech-to-text', ['Groq by default,', 'or OpenAI'], []],
    ['Ask', 136, 'Claude API', ['replies as JSON:'], ['wants_steps', 'steps', 'answer', 'chart']],
  ];
  for (const [stage, height, title, rows, fields] of calls) {
    const mid = rowY(stage) + ROW_H / 2;
    f.card(704, mid - 41, 176, height, title, rows);
    f.lines(704 + PAD, mid - 41 + 47 + rows.length * 18, fields, { mono: true });
    f.text(668, mid - 15, 'internet', { color: 'muted', anchor: 'middle' });
    f.wire([616, mid - 8], [704, mid - 8]);
    f.wire([704, mid + 8], [616, mid + 8]);
  }

  // The Bluetooth link: the question in beside Record, the answer out beside Show.
  // Drawn after the frame, like the wires on the right, so every wire crosses on top of it.
  const links = [
    [heard, 176, 264],
    [shown, 264, 176],
  ];
  for (const [row, from, to] of links) {
    const mid = row + ROW_H / 2;
    f.text(212, mid - 7, 'Bluetooth', { color: 'muted', anchor: 'middle' });
    f.wire([from, mid], [to, mid]);
  }
}

// --------------------------------------------------------------------------- //
/**
 * The sample question and C program, read out of the test that asserts their
 * page counts, so the figure and the test cannot disagree about the input.
 */
function sample() {
  const source = readFileSync(SAMPLE_TEST, 'utf8').replace(/\r\n?/g, '\n');
  const question = /^const SAMPLE_QUESTION = '([^'\\]*)';$/m.exec(source);
  const code = /^const SAMPLE_CODE = `([^`]*)`;$/m.exec(source);
  if (!question || !code) throw new Error('SAMPLE_QUESTION or SAMPLE_CODE not found in test/display.test.ts');
  // The program sits in a template literal, where "\\" stands for one backslash.
  const cooked = code[1].replace(/\\([\s\S])/g, (escaped, ch) => {
    if (ch === '\\' || ch === '`' || ch === '$') return ch;
    throw new Error(`unhandled escape ${escaped} in SAMPLE_CODE`);
  });
  return { question: question[1], code: cooked };
}

/** What the display gets for the sample: line and page counts both ways, and the pages. */
function pagedSample() {
  const { question, code } = sample();
  // The app's own path for a code answer: formatAnswer() in src/answer.ts lays the
  // code out with compactCode(), and GlassesView in src/glasses.ts pages
  // sanitize(text). "As written" skips only the compactCode() step.
  const written = sanitize(`${question}\nA: ${code}`);
  const laidOut = sanitize(`${question}\nA: ${compactCode(code)}`);
  const before = paginate(written);
  const pages = paginate(laidOut);
  // The page counts test/display.test.ts asserts and the README states. If they
  // move, the README sentence and the figure's alt text need the new numbers too.
  if (before.length !== 4 || pages.length !== 3) {
    throw new Error(`the sample pages ${before.length} to ${pages.length}, not 4 to 3`);
  }
  // Lines as the glasses draw them, before the text is cut into pages.
  const drawn = (text) => measureDrawn(text).lineCount;
  return {
    written: { lines: drawn(written), pages: before.length },
    laidOut: { lines: drawn(laidOut), pages: pages.length },
    pages,
  };
}

// A page is drawn at three quarters of the display: 576x288 becomes 432x216.
const SCALE = 0.75;
const PAGE_W = SCREEN_W * SCALE;
const PAGE_H = SCREEN_H * SCALE;
const PITCH = Math.floor(LINE_H * SCALE); // whole pixels, so every line is as sharp as the next
const GAP = 880 - 2 * PAGE_W;

// How far the glasses indent a line, in display pixels (5 px a space).
const indentOf = (line) => measureDrawn(line).lineWidths[0] - measureDrawn(line.trimStart()).lineWidths[0];

/** One page as paginate() returned it: its lines in their slots, the page number at the right. */
function page(f, x, y, content) {
  const rows = content.split('\n');
  if (rows.length > MAX_LINES) throw new Error(`a page of ${rows.length} lines`);
  f.box(x, y, PAGE_W, PAGE_H, { stroke: 'muted', fill: null, weight: 1.5 });
  const first = y + (PAGE_H - MAX_LINES * PITCH) / 2 + 15;
  rows.forEach((row, i) => {
    // withIndicator() pads the last line with spaces to push the page number to the right edge.
    const tucked = i === rows.length - 1 ? /^(.*?) {2,}(\d+\/\d+(?: ▼)?)$/.exec(row) : null;
    const line = tucked ? tucked[1] : row;
    f.text(x + PAD + indentOf(line) * SCALE, first + i * PITCH, line.trimStart(), { size: 14 });
    if (tucked) f.text(x + PAGE_W - PAD, first + i * PITCH, tucked[2], { size: 14, anchor: 'end' });
  });
}

/** The sample C program on the pages paginate() gives it, and the counts both ways. */
function paging(f) {
  const { written, laidOut, pages } = pagedSample();
  const cells = [0, 1, 2, 3].map((i) => [(i % 2) * (PAGE_W + GAP), Math.floor(i / 2) * (PAGE_H + GAP)]);
  pages.forEach((content, i) => page(f, ...cells[i], content));

  const [x, y] = cells[3];
  f.box(x, y, PAGE_W, PAGE_H);
  f.text(x + PAD, y + 27, 'One code answer, as the glasses get it', { size: 15, bold: true });
  f.lines(x + PAD, y + 47, ['paginate() in src/display.ts, run on the sample', 'C program in test/display.test.ts'], {
    color: 'muted',
  });
  const right = x + PAGE_W - PAD;
  f.text(right - 70, y + 91, 'lines', { color: 'muted', anchor: 'end' });
  f.text(right, y + 91, 'pages', { color: 'muted', anchor: 'end' });
  const counts = [
    ['as written', written, 'text'],
    ['laid out by compactCode()', laidOut, 'ok'],
  ];
  counts.forEach(([label, count, color], i) => {
    f.text(x + PAD, y + 112 + i * 21, label);
    f.text(right - 70, y + 112 + i * 21, String(count.lines), { size: 14, mono: true, anchor: 'end' });
    f.text(right, y + 112 + i * 21, String(count.pages), { size: 14, color, bold: true, mono: true, anchor: 'end' });
  });
  f.rule(x + PAD, right, y + 145);
  f.lines(
    x + PAD,
    y + 166,
    [
      `Each outline is one ${SCREEN_W}x${SCREEN_H} page, ${MAX_LINES} lines of ${LINE_H} px.`,
      'Code pages break between lines and keep every',
      'indent; the page number ends the last line.',
    ],
    { color: 'muted' },
  );
}

const FIGURES = {
  flow: [
    flow,
    880,
    rowY('Show') + ROW_H + 41,
    'A question goes from the G2 glasses through the web app on the phone to speech-to-text and Claude, ' +
      'and the answer comes back to the lens.',
  ],
  paging: [
    paging,
    880,
    2 * PAGE_H + GAP,
    'The sample C program on the three pages paginate() gives it, and its line and page counts ' +
      'as written and laid out.',
  ],
};

/** Return {file name: SVG text} for every figure. */
function build() {
  const out = {};
  for (const [name, [draw, width, height, title]] of Object.entries(FIGURES)) {
    for (const theme of ['light', 'dark']) {
      const fig = new Fig(width, height, theme);
      draw(fig);
      out[`${name}-${theme}.svg`] = fig.svg(title);
    }
  }
  return out;
}

/** The counts the paging figure draws that README.md no longer states in words, if any. */
function countsMissingFromReadme() {
  const { written, laidOut } = pagedSample();
  const readme = readFileSync(join(REPO, 'README.md'), 'utf8');
  return [written, laidOut]
    .map(({ lines, pages }) => `${lines} lines and ${pages} pages`)
    .filter((count) => !readme.includes(count));
}

function main() {
  const check = process.argv.slice(2).includes('--check');
  const files = build();
  const stale = [];
  for (const [name, svg] of Object.entries(files)) {
    const path = join(HERE, name);
    if (!check) writeFileSync(path, svg, 'utf8');
    // A checkout may have turned LF into CRLF; that is the same figure.
    else if (!existsSync(path) || readFileSync(path, 'utf8').replace(/\r\n/g, '\n') !== svg) stale.push(name);
  }
  if (stale.length) console.log('differs from figures.mjs:', stale.join(', '));
  const unstated = check ? countsMissingFromReadme() : [];
  if (unstated.length) console.log('README.md does not state what the paging figure draws:', unstated.join('; '));
  if (stale.length || unstated.length) return 1;
  console.log(check ? 'checked' : 'wrote', Object.keys(files).length, 'files in', basename(HERE));
  return 0;
}

process.exitCode = main();
