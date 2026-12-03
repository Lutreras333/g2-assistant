import { getTextWidth, measureTextWrap } from '@evenrealities/pretext';
import { describe, expect, it } from 'vitest';
import {
  INNER_W,
  MAX_BYTES,
  MAX_LINES,
  compactCode,
  looksLikeCode,
  measureDrawn,
  paginate,
  questionHeader,
  sanitize,
  utf8Bytes,
  withIndicator,
} from '../src/display';

const words = (text: string) => text.split(/\s+/).filter(Boolean);
const stripIndicator = (page: string) => page.replace(/\s*\d+\/\d+( ▼)?$/, '');

// Pages are checked the way the glasses draw them: indentation counts (measureDrawn).
function expectEveryPageFits(pages: string[]) {
  for (const page of pages) {
    expect(measureDrawn(page, INNER_W).lineCount).toBeLessThanOrEqual(MAX_LINES);
    expect(utf8Bytes(page)).toBeLessThanOrEqual(MAX_BYTES);
  }
}

// A sample C program (a ring buffer that keeps the last 4 readings), written the usual
// way: 4-space indents, blank lines, each brace on its own line. Unchanged it takes 4 pages.
const SAMPLE_QUESTION = 'Q: Write a ring buffer in C that keeps the last 4 readings.';
const SAMPLE_CODE = `#include <stdio.h>
#define CAP 4

int ring[CAP];
int head = 0;
int used = 0;

void push(int value)
{
    ring[(head + used) % CAP] = value;
    if (used < CAP)
        used++;
    else
        head = (head + 1) % CAP;
}

int main(void)
{
    int readings[7] = {12, 7, 30, 4, 19, 25, 8};

    for (int i = 0; i < 7; i++)
    {
        push(readings[i]);
        if (used == CAP)
        {
            for (int k = 0; k < CAP; k++)
                printf("%d ", ring[(head + k) % CAP]);
            printf("\\n");
        }
    }
    return 0;
}`;

describe('sanitize', () => {
  it('strips Markdown emphasis and code marks, but never "#" lines (code comments)', () => {
    expect(sanitize('## Result\n**Answer:** `2x`')).toBe('## Result\nAnswer: 2x');
    expect(sanitize('#include <stdio.h>\n# total so far')).toBe('#include <stdio.h>\n# total so far');
  });

  it('turns * bullets into dashes, but not indented " * " comment lines', () => {
    expect(sanitize('* one\n* two')).toBe('- one\n- two');
    expect(sanitize('/*\n * returns 1 if valid\n */')).toBe('/*\n * returns 1 if valid\n */');
  });

  it('leaves "+" lines and underscores alone (they are math and names, not Markdown)', () => {
    expect(sanitize('  456\n+ 789\n= 1245')).toBe('456\n+ 789\n= 1245');
    expect(sanitize('__init__ and x_1')).toBe('__init__ and x_1');
  });

  it('never changes code that only looks like Markdown or LaTeX', () => {
    for (const code of [
      'void swap(int **a, int **b) {',
      'd = (a**2 + b**2) ** 0.5',
      '/** returns 1 if valid **/',
      'printf("\\[%d\\]\\n", a[i]);',
      'm = re.match(r"\\((\\d+)\\)", s)',
    ]) {
      expect(sanitize(code)).toBe(code);
    }
  });

  it('still cleans Markdown and LaTeX in prose', () => {
    expect(sanitize('the **answer** is \\(x^2\\).')).toBe('the answer is x^2.');
  });

  it('keeps indentation inside the text', () => {
    expect(sanitize('Q: x\nfor (i = 0; i < n; i++) {\n  c++;\n}')).toBe('Q: x\nfor (i = 0; i < n; i++) {\n  c++;\n}');
  });

  it('keeps symbols the glasses can draw', () => {
    expect(sanitize('x² + √2 ≤ π → ∫ ¥1,200 ラーメン')).toBe('x² + √2 ≤ π → ∫ ¥1,200 ラーメン');
  });

  it('rewrites superscripts and subscripts the font lacks', () => {
    expect(sanitize('d/dx xⁿ = n·xⁿ⁻¹')).toBe('d/dx x^n = n·x^(n-1)');
    expect(sanitize('xⁿ⁺¹ and x² and x¹⁰')).toBe('x^(n+1) and x² and x¹⁰'); // ¹⁰ exists in the font
    expect(sanitize('H₂O')).toBe('H₂O'); // ₂ exists in the font
    expect(sanitize('aₙ₊₁')).toBe('a_(n+1)');
  });

  it('leaves dollar amounts alone', () => {
    expect(sanitize('It costs $5 and $10.')).toBe('It costs $5 and $10.');
  });

  it('drops LaTeX display delimiters', () => {
    expect(sanitize('\\( x^2 \\) and $$y$$')).toBe('x^2  and y');
  });
});

describe('compactCode', () => {
  it('lays C out for the glasses: no blank lines, "{" joins the line above, 2-space indents', () => {
    expect(compactCode(SAMPLE_CODE)).toBe(
      [
        '#include <stdio.h>',
        '#define CAP 4',
        'int ring[CAP];',
        'int head = 0;',
        'int used = 0;',
        'void push(int value) {',
        '  ring[(head + used) % CAP] = value;',
        '  if (used < CAP)',
        '    used++;',
        '  else',
        '    head = (head + 1) % CAP;',
        '}',
        'int main(void) {',
        '  int readings[7] = {12, 7, 30, 4, 19, 25, 8};',
        '  for (int i = 0; i < 7; i++) {',
        '    push(readings[i]);',
        '    if (used == CAP) {',
        '      for (int k = 0; k < CAP; k++)',
        '        printf("%d ", ring[(head + k) % CAP]);',
        '      printf("\\n");',
        '    }',
        '  }',
        '  return 0;',
        '}',
      ].join('\n'),
    );
  });

  it('keeps 2-space steps when a block comment is present, and pointers stay code', () => {
    const c = [
      '/*',
      ' * returns 1 if valid, 0 if not',
      ' */',
      'int check(int *p)',
      '{',
      '    *p = 0;',
      '    if (*p < 0)',
      '    {',
      '        return 0;',
      '    }',
      '    else',
      '    {',
      '        return 1;',
      '    }',
      '}',
    ].join('\n');
    expect(compactCode(c)).toBe(
      [
        '/*',
        ' * returns 1 if valid, 0 if not',
        ' */',
        'int check(int *p) {',
        '  *p = 0;',
        '  if (*p < 0) {',
        '    return 0;',
        '  } else {',
        '    return 1;',
        '  }',
        '}',
      ].join('\n'),
    );
  });

  it('shows backticks in code as ‘ (the font has no backtick)', () => {
    const js = 'function hi(name) {\n    const s = `hi ${name}`;\n    return s;\n}';
    expect(compactCode(js)).toBe('function hi(name) {\n  const s = ‘hi ${name}‘;\n  return s;\n}');
    expect(sanitize(compactCode(js))).toContain('‘hi ${name}‘');
  });

  it('recognizes typical Python, but not a few lines of math', () => {
    expect(looksLikeCode('def area(r):\n    pi = 3.14159\n    a = pi * r * r\n    return a')).toBe(true);
    expect(looksLikeCode('x = 2\ny = 3\nz = x + y')).toBe(false);
  });

  it('never tucks a "{" into a comment', () => {
    const c = 'int main(void) // entry\n{\n    return 0;\n}';
    expect(compactCode(c)).toBe('int main(void) // entry\n{\n  return 0;\n}');
  });

  it('keeps Python structure (indentation is meaningful there)', () => {
    const py = 'def total(xs):\n    s = 0\n\n    for x in xs:\n        s += x\n    return s';
    expect(compactCode(py)).toBe('def total(xs):\n  s = 0\n  for x in xs:\n    s += x\n  return s');
  });

  it('leaves text that is not code alone', () => {
    const prose = 'Take the Yamanote Line.\n\nIt runs every 3 minutes.\n{Ask staff if unsure}';
    expect(looksLikeCode(prose)).toBe(false);
    expect(compactCode(prose)).toBe(prose);
  });
});

describe('paginate', () => {
  it('keeps short text on one page with no page number', () => {
    expect(paginate('d/dx x² = 2x')).toEqual(['d/dx x² = 2x']);
  });

  it('fits the sample C program in 3 pages instead of 4, breaking only between lines and keeping every indent', () => {
    expect(paginate(`${SAMPLE_QUESTION}\nA: ${SAMPLE_CODE}`)).toHaveLength(4); // as written
    const text = `${SAMPLE_QUESTION}\nA: ${compactCode(SAMPLE_CODE)}`;
    const pages = paginate(text);
    expect(pages).toHaveLength(3);
    expectEveryPageFits(pages);
    expect(pages.map(stripIndicator).join('\n')).toBe(text); // nothing lost, no indent dropped
    expect(pages[0].endsWith('1/3 ▼')).toBe(true);
    expect(pages[2].endsWith('3/3')).toBe(true);
  });

  it('counts indentation the way the glasses draw it, so the page number never spills past the edge', () => {
    for (const last of ['  }', '    count++;', '      return 0;', '            deeply.nested(call);']) {
      const page = withIndicator(`x\n${last}`, '2/4 ▼');
      const lastLine = page.split('\n').pop()!;
      expect(getTextWidth(lastLine)).toBeLessThanOrEqual(INNER_W);
      expect(measureDrawn(page).lineCount).toBeLessThanOrEqual(3);
    }
  });

  it('never pads a page past the 999-byte limit', () => {
    const dense = Array.from({ length: 12 }, () => '漢字'.repeat(20)).join('\n');
    for (const page of paginate(dense)) expect(utf8Bytes(page)).toBeLessThanOrEqual(MAX_BYTES);
  });

  it('puts the page number on the last line when there is room, so no line is spent on it', () => {
    const tucked = withIndicator('short last line', '2/4 ▼');
    expect(tucked.split('\n')).toHaveLength(1);
    expect(tucked.endsWith('2/4 ▼')).toBe(true);
    expect(measureTextWrap(tucked, INNER_W).lineCount).toBe(1);

    const full = 'x'.repeat(50); // a line too full to share
    expect(withIndicator(full, '2/4 ▼')).toBe(`${full}\n2/4 ▼`);
  });

  it('splits long English text into pages that fit, losing no words', () => {
    const text = Array.from({ length: 60 }, (_, i) => `Sentence number ${i + 1} explains one more small idea.`).join(' ');
    const pages = paginate(text);
    expect(pages.length).toBeGreaterThan(2);
    expectEveryPageFits(pages);
    pages.forEach((page, i) => {
      expect(page.endsWith(i < pages.length - 1 ? `${i + 1}/${pages.length} ▼` : `${i + 1}/${pages.length}`)).toBe(true);
    });
    expect(words(pages.map(stripIndicator).join(' '))).toEqual(words(text));
  });

  it('prefers ending a page at a line break over cutting a line in half', () => {
    const lines = Array.from({ length: 30 }, (_, i) => `Step ${i + 1}: a short line of working`);
    const pages = paginate(lines.join('\n'));
    for (const page of pages) {
      for (const line of stripIndicator(page).split('\n')) expect(lines).toContain(line);
    }
  });

  it('splits Japanese text with no spaces', () => {
    const text = 'ラーメンは日本の人気料理です。'.repeat(40);
    const pages = paginate(text);
    expect(pages.length).toBeGreaterThan(1);
    expectEveryPageFits(pages);
    expect(pages.map(stripIndicator).join('')).toBe(text);
  });

  it('hard-cuts a single word longer than a page', () => {
    const text = 'x'.repeat(2000);
    const pages = paginate(text);
    expectEveryPageFits(pages);
    expect(pages.map(stripIndicator).join('')).toBe(text);
  });

  it('respects the 999-byte container limit for wide characters', () => {
    const pages = paginate('漢'.repeat(600));
    expectEveryPageFits(pages);
  });
});

describe('questionHeader', () => {
  it('fits a long question on one line', () => {
    const header = questionHeader('what is the derivative of x squared plus three x minus seven times the sine of x over two');
    expect(header.startsWith('Q: ')).toBe(true);
    expect(header.includes('\n')).toBe(false);
    expect(measureTextWrap(header, INNER_W).lineCount).toBe(1);
  });
});
