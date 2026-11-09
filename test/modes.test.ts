import { describe, expect, it } from 'vitest';
import { answerMode, effortFor, looksLikeMath, steering } from '../src/modes';
import fixture from './fixtures/modes-phrasings.json';

// About 1,260 labeled phrasings written by independent reviewers (speech-to-text style),
// covering math, Japan travel, opt-outs, explicit requests and trap words. About 400 of
// them were written blind, without seeing this code.
const PHRASINGS = fixture as { q: string; expect: 'brief' | 'detailed'; math?: boolean }[];

describe('steering: labeled phrasings', () => {
  it('never forces the wrong answer (anything unclear is left to Claude)', () => {
    const wrongWay = PHRASINGS.filter((p) => {
      const s = steering(p.q);
      return (p.expect === 'brief' && s === 'detailed') || (p.expect === 'detailed' && s === 'brief');
    }).map((p) => `want ${p.expect}, forced ${steering(p.q)}: ${p.q}`);
    expect(wrongWay).toEqual([]);
  });

  it('settles at least 90% of the explicit requests for steps on its own', () => {
    const asks = PHRASINGS.filter((p) => p.expect === 'detailed');
    const settled = asks.filter((p) => steering(p.q) === 'detailed').length;
    expect(settled / asks.length).toBeGreaterThanOrEqual(0.9);
  });

  it('spots every clearly mathematical question', () => {
    const missed = PHRASINGS.filter((p) => p.math === true && !looksLikeMath(p.q)).map((p) => p.q);
    expect(missed).toEqual([]);
  });
});

describe('steering: the cases the reviews caught', () => {
  it.each([
    // The user's own wording, and other explicit opt-outs
    'No long as explanation, just tell me the capital of Australia.',
    'Quick answer, no long explanation, what is the integral of cosine x?',
    "I don't want a detailed answer, what's a JR Pass?",
    "You don't have to show your work. What's 81 divided by 9?",
    'No steps or explanation, what is 12 times 12?',
    'Just the answer, step by step is not needed.',
    'Skip the proof. Does every tree with n vertices have n minus 1 edges?',
    'how do i solve for x in 3x plus 5 equals 20 wait no just give me x',
    // A phrase to translate is not a request, whatever its words say.
    'How do you say "can you write it down" in Japanese?',
  ])('forced brief: %s', (question) => {
    expect(steering(question)).toBe('brief');
  });

  it.each([
    "How'd you get that?",
    'Step by step, no explanation.',
    'No explanation, just the steps written out.',
    "Don't just give me the answer, show me the steps.",
    "Don't skip any steps.",
    'Give me this math question with steps detailed, such as how you would write it down step by step.',
    'Go into detail about how the Shinkansen stays on time.',
    'Solve it line by line.',
    'no wait, show me the steps',
  ])('forced detailed: %s', (question) => {
    expect(steering(question)).toBe('detailed');
  });

  it.each([
    // Trap words in their ordinary sense: never forced to detailed, Claude keeps them brief.
    'Are there a lot of steps at Fushimi Inari?',
    'Is 12,000 steps a day too much?',
    'Where can I get a detailed map of Kyoto?',
    'Do I need proof of onward travel to enter Japan?',
    'How do I justify text in Google Docs?',
    'Where does the name Tokyo derive from?',
    'whats a proof by induction',
    // Unusual ways of asking: not caught by the patterns, so Claude decides.
    'Unpack that a little.',
    'Give me the how, not just the what.',
  ])('left to Claude: %s', (question) => {
    expect(steering(question)).toBe('auto');
  });

  it.each([
    'Explanation not needed, what is 12 times 12?',
    'Steps not needed, what is 12 times 12?',
    'The explanation is unnecessary, just tell me the answer.',
    "I'm not asking for an explanation, what is 9 times 7?",
    'I know how to do it step by step, just give me the answer.',
  ])('an opt-out the old patterns missed is never turned into a request: %s', (question) => {
    expect(steering(question)).not.toBe('detailed');
  });

  it('a self-correction fixes the content, not the request for steps', () => {
    expect(steering('Step by step please, and never mind the units')).toBe('detailed');
    // The request before "wait no" stands unless something after it settles the mode;
    // Claude reads the whole sentence.
    expect(steering('Solve 3x plus 5 equals 20 step by step, wait no, 3x plus 5 equals 26')).not.toBe('brief');
    expect(steering('no wait, show me the steps')).toBe('detailed');
  });

  it('a request after a phrase to translate still counts', () => {
    expect(steering('How do I say excuse me? Explain the difference between sumimasen and gomen nasai.')).toBe('detailed');
  });

  it('in a request for a program, "line by line" or "each step" describes the output, so Claude decides', () => {
    expect(steering('Write a program that prints a triangle of stars line by line')).toBe('auto');
    expect(steering('Write a C function that returns each step of the bubble sort')).toBe('auto');
    expect(steering('Solve it line by line')).toBe('detailed');
  });

  it('answerMode is the words-only view: brief unless an explicit request was found', () => {
    expect(answerMode('Unpack that a little.')).toBe('brief');
    expect(answerMode('Step by step, no explanation.')).toBe('detailed');
  });
});

describe('effortFor', () => {
  it('thinks harder on math and on requested working', () => {
    expect(effortFor('What is 17 times 23?', 'auto')).toBe('medium');
    expect(effortFor('Explain photosynthesis.', 'detailed')).toBe('medium');
  });

  it('stays fast on everything else', () => {
    expect(effortFor('What is the capital of Japan?', 'auto')).toBe('low');
    expect(effortFor('How do you say thank you in Japanese?', 'auto')).toBe('low');
  });

  it('thinks harder on programming questions, even without a number in them', () => {
    expect(effortFor('Write a function that pushes onto a stack', 'auto')).toBe('medium');
    expect(effortFor('Why does my C program print garbage after the loop?', 'auto')).toBe('medium');
  });

  it('a follow-up that refers back to a math answer keeps the extra thinking, however long', () => {
    expect(effortFor("Where's that number coming from? I don't see how you got there.", 'auto', 'medium')).toBe('medium');
  });

  it('keeps the extra thinking for a short follow-up to a math question', () => {
    expect(effortFor('Are you sure?', 'auto', 'medium')).toBe('medium');
    expect(effortFor("That's wrong, try again.", 'auto', 'medium')).toBe('medium');
    expect(effortFor('Are you sure?', 'auto', 'low')).toBe('low');
    expect(effortFor('Okay, and what time does the last train to Kyoto leave tonight?', 'auto', 'medium')).toBe('low');
  });
});
