// Fitting text onto the G2 display: 576x288 px, fixed 27 px line height,
// at most 999 UTF-8 bytes per text container. Measurements come from
// @evenrealities/pretext, which replicates the glasses' font metrics.
import { getAdvW, getTextWidth, measureTextWrap, pxTruncate } from '@evenrealities/pretext';

export const SCREEN_W = 576;
export const SCREEN_H = 288;
export const LINE_H = 27;
export const PAD = 4;
export const INNER_W = SCREEN_W - 2 * PAD;
export const MAX_LINES = Math.floor((SCREEN_H - 2 * PAD) / LINE_H); // 10
export const MAX_BYTES = 999;
const SPACE_W = getTextWidth(' '); // 5 px
const INDICATOR_GAP = 15; // px between the text and a page number on the same line
// Width/bytes to reserve for the page number while deciding what fits on a page.
const INDICATOR_PLACEHOLDER = '99/99 ▼';

const encoder = new TextEncoder();
export const utf8Bytes = (s: string): number => encoder.encode(s).length;

const SUPERSCRIPT_RUN = /[²³¹⁰-ⁿ]+/gu;
const SUBSCRIPT_RUN = /[₀-₟]+/gu;
const WIDE = /[　-鿿가-힯＀-￯]/u;

function hasGlyph(ch: string): boolean {
  if (ch === '\n' || ch === ' ') return true;
  return getAdvW(ch.codePointAt(0)!) > 0;
}

// "xⁿ⁻¹" -> "x^(n-1)" when the font lacks any of the raised characters.
function flattenScripts(text: string, pattern: RegExp, marker: string): string {
  return text.replace(pattern, (run) => {
    if (Array.from(run).every(hasGlyph)) return run;
    const plain = run.normalize('NFKC').replace(/−/g, '-');
    return Array.from(plain).length > 1 ? `${marker}(${plain})` : marker + plain;
  });
}

// Replacement for a character the glasses font cannot draw.
function substitute(ch: string): string {
  const plain = ch.normalize('NFKC');
  if (plain !== ch && Array.from(plain).every(hasGlyph)) return plain;
  return '?';
}

/** Strip Markdown/LaTeX leftovers and replace glyphs the glasses can't render (code-safe). */
export function sanitize(text: string): string {
  const cleaned = text
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, '  ')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/```[a-z]*\n?/gi, '')
    // The glasses font has no backtick glyph, so `code` marks are dropped.
    .replace(/`([^`\n]*)`/g, '$1')
    // "* item" bullets at the very start of a line become "- item". Nothing else is
    // rewritten so code survives: "#" lines, "+" signs, indented " * " comments.
    .replace(/^\*\s+/gm, '- ')
    .replace(/\$\$/g, '')
    .replace(/\\[()[\]]/g, '')
    .replace(/[  ]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const flattened = flattenScripts(flattenScripts(cleaned, SUPERSCRIPT_RUN, '^'), SUBSCRIPT_RUN, '_');
  let out = '';
  for (const ch of flattened) out += hasGlyph(ch) ? ch : substitute(ch);
  return out;
}

export function fits(text: string, lines: number, width = INNER_W, maxBytes = MAX_BYTES): boolean {
  return utf8Bytes(text) <= maxBytes && measureTextWrap(text, width).lineCount <= lines;
}

// String indices where a page may end: after whitespace, after a hyphen,
// or between wide (CJK) characters.
function breakPoints(text: string): number[] {
  const points: number[] = [];
  let index = 0;
  let prev = '';
  for (const ch of text) {
    if (index > 0 && (/\s/.test(prev) || prev === '-' || WIDE.test(prev) || WIDE.test(ch))) {
      points.push(index);
    }
    prev = ch;
    index += ch.length;
  }
  points.push(text.length);
  return points;
}

// Code point boundaries, for hard-cutting a word longer than a page.
function codePointBoundaries(text: string): number[] {
  const points: number[] = [];
  let index = 0;
  for (const ch of text) {
    index += ch.length;
    points.push(index);
  }
  return points;
}

// Largest candidate cut whose prefix still fits (per `ok`); -1 if none does.
function largestFitting(text: string, candidates: number[], ok: (prefix: string) => boolean): number {
  let lo = 0;
  let hi = candidates.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (ok(text.slice(0, candidates[mid]).trimEnd())) {
      best = candidates[mid];
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

function pageIndicator(index: number, total: number): string {
  return index < total - 1 ? `${index + 1}/${total} ▼` : `${index + 1}/${total}`;
}

/**
 * Put the page number after the text without spending a line on it: right-aligned
 * at the end of the last line when there is room, otherwise on a line of its own.
 */
export function withIndicator(body: string, indicator: string, width = INNER_W): string {
  const lineWidths = measureTextWrap(body, width).lineWidths;
  const last = lineWidths[lineWidths.length - 1] ?? 0;
  const free = width - last - getTextWidth(indicator);
  if (body && free >= INDICATOR_GAP + SPACE_W) {
    // One space of slack so kerning can never push the number onto a new line.
    return body + ' '.repeat(Math.floor(free / SPACE_W) - 1) + indicator;
  }
  return `${body}\n${indicator}`;
}

/**
 * Split text into screens of up to 10 lines. Pages break between lines where
 * possible (never mid-line when a clean break is close), keep each line's
 * indentation, and carry a "2/4 ▼" page number tucked into the last line.
 */
export function paginate(text: string, maxLines = MAX_LINES, width = INNER_W): string[] {
  const all = text.replace(/^\n+|\s+$/g, '');
  if (!all.trim()) return [''];
  if (fits(all, maxLines, width)) return [all];

  const fitsPage = (body: string) => fits(withIndicator(body, INDICATOR_PLACEHOLDER, width), maxLines, width);
  const bodies: string[] = [];
  let rest = all;
  while (rest) {
    if (fitsPage(rest)) {
      bodies.push(rest);
      break;
    }
    const points = breakPoints(rest);
    const anyCut = largestFitting(rest, points, fitsPage);
    // Prefer ending the page at a line break, unless that wastes much of the page.
    const lineCut = largestFitting(rest, points.filter((i) => rest[i - 1] === '\n'), fitsPage);
    let cut = lineCut > 0 && lineCut >= anyCut * 0.6 ? lineCut : anyCut;
    if (cut <= 0) cut = largestFitting(rest, codePointBoundaries(rest), fitsPage);
    if (cut <= 0) cut = rest.codePointAt(0)! > 0xffff ? 2 : 1; // always make progress
    const atLineBreak = rest[cut - 1] === '\n';
    bodies.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut);
    // Keep the indentation of a line that starts the next page; only a page that
    // starts mid-line drops the leftover space.
    rest = atLineBreak ? rest.replace(/^\n+/, '') : rest.replace(/^[ ]+/, '').replace(/^\n+/, '');
  }
  return bodies.map((body, i) => withIndicator(body, pageIndicator(i, bodies.length), width));
}

// ---------------------------------------------------------------------------
// Code on a 10-line screen.

const CODE_LINE =
  /[;{}]\s*$|^\s*[{}]|^\s*(?:for|while|if|elif|with)\b.*:\s*$|^\s*(?:#include|#define|import\b|from\s+\S+\s+import\b|def\s|class\s|public\s|private\s|static\s|function\s|const\s|let\s|var\s|return\b|if\s*\(|for\s*\(|while\s*\(|switch\s*\(|elif\s|else\b|try:|except\b|print\s*\(|printf\s*\()/;

/** Several lines that mostly look like source code. */
export function looksLikeCode(text: string): boolean {
  const lines = text.split('\n').filter((line) => line.trim());
  if (lines.length < 3) return false;
  return lines.filter((line) => CODE_LINE.test(line)).length / lines.length >= 0.5;
}

/**
 * Lay out code for the glasses without changing what it does: no blank lines,
 * a lone "{" joins the line above it, and indentation steps are 2 spaces
 * (10 px) instead of 4. Text that isn't code is returned unchanged.
 */
export function compactCode(text: string): string {
  if (!looksLikeCode(text)) return text;
  const lines = text.replace(/\t/g, '    ').split('\n');
  const indents = lines
    .filter((line) => line.trim())
    .map((line) => line.length - line.trimStart().length)
    .filter((n) => n > 0);
  const unit = indents.length ? Math.min(...indents) : 4;
  const out: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    // Join a lone "{" to the line above, unless that line ends in a comment or is a
    // preprocessor line (the brace would read as part of the comment or the macro).
    const previous = out[out.length - 1];
    if (trimmed === '{' && previous !== undefined && !/\/\/|\*\/\s*$|^\s*#/.test(previous)) {
      out[out.length - 1] += ' {';
      continue;
    }
    const level = Math.round((line.length - line.trimStart().length) / unit);
    out.push('  '.repeat(level) + trimmed);
  }
  return out.join('\n');
}

/** One-line "Q: ..." header showing what speech-to-text heard. */
export function questionHeader(question: string, width = INNER_W): string {
  const prefix = 'Q: ';
  const oneLine = sanitize(question).replace(/\s+/g, ' ');
  return prefix + pxTruncate(oneLine, width - getTextWidth(prefix));
}
