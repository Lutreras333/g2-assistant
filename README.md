# G2 Assistant

[![ci](https://github.com/Lutreras333/g2-assistant/actions/workflows/ci.yml/badge.svg)](https://github.com/Lutreras333/g2-assistant/actions/workflows/ci.yml)

Ask Claude a question by voice and read the answer on Even Realities G2 glasses.
It can also translate a photographed sign or menu.
I built it for everyday questions, study sessions and travel.

**Status:** build 0.1.5 is on Even Hub beta and in use on my own G2; this repo is at 0.1.6. TypeScript, strict; 171 tests.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/flow-dark.svg">
  <img alt="Diagram of how one spoken question travels. Left: the G2 glasses, which run none of this code. The ring or a temple (hold, speak, let go) and the microphone (16 kHz PCM frames) reach the phone over Bluetooth. Center: this web app on the phone, HTML and TypeScript inside the Even app, in seven stages. Record (src/app.ts): a silent recording is never sent. Transcribe (src/wav.ts, src/stt.ts): one WAV file goes over the internet to a speech-to-text service, Groq by default or OpenAI, and the question comes back as text. Decide (src/modes.ts): brief, detailed or left to Claude, and how hard to think. Ask (src/claude.ts): the question and mode go over the internet to the Claude API, which streams back a reply as JSON with the fields wants_steps, steps, answer and chart. Parse (src/answer.ts): the partial JSON is closed and parsed mid-stream. Page (src/display.ts): Even's font metrics, 10 lines to a page. Show (src/glasses.ts): one text container, updates throttled, sent over Bluetooth to the lens of the glasses, a 576x288 display, a page at a time. Parse, Page and Show repeat as the reply streams in." src="docs/img/flow-light.svg" width="880">
</picture>

What was interesting to build:

- **A reply you can show before it is finished.** Claude answers in a small JSON shape (`wants_steps`, `steps`, `answer`, `chart`); the app closes the partial JSON and parses it mid-stream, so text appears on the lens while the reply is still arriving (`src/answer.ts`).
- **Paging for a 576x288 text display.** Answers are split into pages using Even's font-metrics library (`@evenrealities/pretext`): a page ends at a line break when one is close, otherwise at a word boundary, and code keeps its indents (`src/display.ts`).
- **Pictures on a display that only takes small images.** A graph is drawn in greys on a 288x288 phone-side canvas, cut into two 288x144 PNG tiles (the largest image the glasses accept; Even's SDK reduces them to 16 shades) and sent to two image containers (`src/chart.ts`, `src/glasses.ts`).
- **Deciding how much to say.** Word patterns settle the clear cases and Claude judges the rest; a labeled set of 1,262 question phrasings, written in speech-to-text style by separate Claude review passes (about 400 of them without access to the code), guards the patterns against forcing the wrong mode (`src/modes.ts`, `test/fixtures/`).
- **Keeping speech-to-text from inventing words.** A recording under a loudness floor (RMS below about -56 dBFS: a dead or muted mic) is never sent, no vocabulary prompt goes with the audio (Whisper echoes prompts back as speech), and the phone page shows each recording's length and loudness, to tell a mic problem from a recognition problem (`src/app.ts`, `src/wav.ts`, `src/stt.ts`).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/paging-dark.svg">
  <img alt="The sample C program in test/display.test.ts as paginate() in src/display.ts pages it, drawn as three outlines, each one 576x288 page of 10 lines of 27 px. Page 1 holds the question line (Q: Write a ring buffer in C that keeps the last 4 readings.) and the first nine lines of the answer, and its last line ends with the page number 1/3 and a down arrow. Page 2 holds the next ten lines and ends with 2/3 and a down arrow. Page 3 holds the last five lines and ends with 3/3. Every page breaks between lines and every indent is kept. A table gives the counts: as written, 33 lines and 4 pages; laid out by compactCode(), 25 lines and 3 pages." src="docs/img/paging-light.svg" width="880">
</picture>

## Where the code runs

- **The glasses don't run any of this code.** They show text, record audio, and send taps and long-presses.
- **The app runs on your phone, inside the Even app**, as a small web page. Through Even's SDK it draws text on the glasses, opens the glasses mic, and receives ring and temple input.
- **The thinking happens in the cloud:** a speech-to-text service turns the glasses-mic recording into text, and Claude answers. Claude itself can't take audio (no audio input in the API, checked November 2026), so the speech-to-text step is a separate service: Groq by default (free tier, no card), or OpenAI.
- **While developing,** the app is served from your computer, and the Even app loads it over your Wi-Fi from a QR code. `npm run pack` builds a package (`.ehpk`) you can upload to Even Hub, so the app no longer depends on the computer.

## Using it

| Do this | What happens |
|---|---|
| Hold the ring (or a temple) | "Starting mic..." then "Listening - speak now." |
| Speak, then let go | The question appears as `Q: ...` and just the answer under it: `A: 2x` |
| Ask for the working | Ask any way you like: "step by step", "show your work", "walk me through it", "unpack that", "how'd you get that?". You get the steps one per line, like on paper, then `A: ...` |
| Say "just the answer" or "no steps" | You get only the answer, even for a problem that would otherwise show its working |
| Tap once, then tap again | Same as holding, without holding |
| Swipe down / up | Next / previous page of a long answer (`2/4 ▼` at the bottom right) |
| Ask to graph, plot or sketch something | The picture appears on the left of the glasses, the answer beside it. "graph x squared from minus 3 to 3", "sketch sine and cosine on one graph", "compare the populations of Tokyo, Osaka and Kyoto as a bar chart" |
| Glasses menu, then **Translate photo** | Take a photo on the phone; the English appears on the glasses |
| Glasses menu, then **New chat** | Forget the conversation (follow-up questions otherwise remember it) |
| Open it from the glasses menu | It listens right away: speak, then tap to send (or hold and let go). A recording nobody sends within 20 s is dropped. Turn this off in Settings. |
| Double-tap the ring or a temple | Exit, after the usual confirmation |

The phone page mirrors what the glasses show, keeps a history of questions and answers, and holds the settings.

## Setup

1. **Keys.**
   - **Claude:** console.anthropic.com, under API Keys (add a few dollars of credit under Billing).
   - **Speech-to-text:** console.groq.com, under API Keys. It's free with no card; the free tier allows 2,000 questions a day. You can use an OpenAI key instead if you prefer.
2. **Run the dev server** (PC and phone on the same Wi-Fi):
   ```
   npm install
   npm run dev
   npm run qr        # in a second terminal; shows a QR code
   ```
3. **Open it on the phone.** In the Even app, turn on developer mode and scan the QR code. If the phone can't load it, allow Node.js through Windows Firewall on private networks.
4. **Enter both keys** under Settings on the phone page, tap **Save**, then **Test Claude key**. The keys are stored by the Even app on your phone and never leave it except to call those two APIs.

## Testing without the glasses

```
npm run dev
npm run sim:mock   # official G2 simulator; canned answers, no API calls, no keys needed
npm run sim        # same, but real API calls (needs keys in Settings)
npm test           # unit tests: paging, symbols, audio format, the whole hold-to-talk flow
```

`test/fixtures/modes-phrasings.json` holds 1,262 question phrasings labeled "brief" or "detailed". They were written in speech-to-text style by separate Claude review passes (about 400 of them without access to the code) and cover math, Japan travel, opt-outs ("no long explanation"), requests for steps, and trap words like stairs "steps" or "proof" of address. The word patterns must never force the wrong mode on any of them.

In the simulator, hold the touch area (or use its long-press control) to talk through your PC mic. Add `?debug` to the URL to log events and screen updates to the simulator console.

## Choices worth knowing

- **Answers only, unless you ask or the problem needs working.** Claude replies in separate fields: `wants_steps`, `steps` and `answer`. The glasses show only `answer` unless you asked for the working, or the question is a worked problem (an integral, a limit, a system of equations, a proof) whose honest working is three or more lines on paper. Then the steps come first, the way they would be written by hand (for an integral: the method, the u and du lines or the parts table, the back-substitution, the + C), and the final answer last. Clear wording settles it in the app (`src/modes.ts`): "step by step" always gives steps, and "just the answer" or "no long explanation" always gives only the answer, worked problem or not. Anything the patterns do not settle is left to Claude, for example "unpack that" or "give me the how, not just the what" (both are cases in `test/modes.test.ts`).
- **Answers the way you'd write them by hand.** When the question is exact, the answer stays exact and simplified: 15/4, not 3.75; 2√3, not 3.46; π/6, not 0.52. The steps keep fractions too. Decimals appear only when the question asks for one (a decimal, a percentage, "roughly", "to two places") or its own numbers are decimals, money or measurements. An unwieldy exact answer gets ≈ and a decimal after it.
- **Code on the glasses.** Code answers are laid out to fit: no blank lines, a lone `{` joins the line above, and indents are 2 spaces. Code pages break between lines, keep every indent, and the page number sits at the end of the last line, not on its own line. The sample C program in `test/display.test.ts` goes from 4 pages to 3.
- **Your own style notes.** The Style notes box in Settings takes free-text instructions that are sent with every question, for example how you want code formatted or a language to answer in. They are stored on the phone with the other settings, and the default is empty. `askSystem` in `src/claude.ts` adds them after the built-in instructions.
- **Accuracy over speed for math.** Math questions, programming questions and requested steps get Claude's `medium` effort (more thinking before it answers); other questions use `low`, so they're fast. The thinking is never shown, so it doesn't make the answer longer. Integrals, limits, series, proofs, differential equations, systems of equations and similar multi-step math problems get `high`: several lines of working where a slip anywhere spoils the answer. A word list in `src/modes.ts` (`HARD_MATH`) decides which questions those are, and the prompt in `src/claude.ts` says how the working is laid out, one operation per line.
- **Model:** `claude-opus-5-5`. You can switch to `claude-haiku-5-5` in Settings for faster, cheaper answers, or to `claude-sonnet-5-5` for something in between.
- **Safety fallback is on.** If Claude's safety filters wrongly decline a normal question, the request is retried on another model automatically (`fallbacks: "default"`).
- **Graphs.** Claude can't send pictures, and the glasses can't draw pixels, only text, lists and images of at most 288x144 (16 shades of green). So Claude fills a `chart` field in its JSON (a function sampled into 40-80 points per curve, or a few bars), the app draws it on a 288x288 canvas on the phone (`src/chart.ts`), cuts it into two PNG tiles and sends them to two image containers; the text moves to the right half of the screen. Claude decides when a picture was asked for. A curve racing up an asymptote is clipped rather than flattening the rest.
- **Which microphone.** The Microphone setting picks the glasses' mic array (default) or the phone's microphone, which also means any earbuds or clip-on mic the phone is using. Both deliver the same 16 kHz PCM, so nothing else changes. In a noisy place a mic 5 cm from your mouth beats the glasses' far-field array. Needs the `phone-microphone` permission (declared in app.json).
- **Speech-to-text hygiene.** Whisper invents words when it hears silence, and echoes any vocabulary prompt back as the "transcription". So the app sends no prompt, never sends a recording that is pure silence (it says so on the glasses instead), and pins the spoken language to English (the Spoken language setting; `auto` lets Whisper guess). Each entry on the phone page shows how long the recording was and how loud, to tell a mic problem from a recognition problem.
- **Display rules.** The screen is 576x288 with about 10 lines of roughly 55 characters. Answers are plain text. Math symbols the font can draw (² ³ √ π ∫ ≤ →) are kept; others are rewritten (`xⁿ⁻¹` becomes `x^(n-1)`). Text is split into pages using Even's own font measurements (`@evenrealities/pretext`).
- **Privacy.** Your voice goes to the speech-to-text service you picked (Groq or OpenAI); question text and photos go to Anthropic. Nothing else is sent anywhere.
- **Not built: speech-to-text on the phone itself.** Every recording goes to the cloud service you picked; I have not tried running a model on the phone.

## Files

| File | What it does |
|---|---|
| `src/app.ts` | Controller: hold or tap to talk, menu, conversation memory, cancelling |
| `src/glasses.ts` | The glasses screen: one full-screen text container, paging, throttled updates |
| `src/display.ts` | Fits text to the display: symbol cleanup, pages, the `Q:` header |
| `src/modes.ts` | Brief, detailed, or left to Claude: reads clear requests and opt-outs, and picks how hard Claude thinks |
| `src/answer.ts` | The `{wants_steps, chart, steps, answer}` reply format: parsing (also mid-stream) and what gets shown |
| `src/chart.ts` | Validates Claude's chart, plans the axes, draws it and cuts the PNG tiles |
| `src/backend.ts` | The two cloud services behind one interface, plus the mock used by `?mock` |
| `src/image.ts` | Downscales a photo before it goes to Claude |
| `src/settings.ts` | Settings kept on the phone by the Even app |
| `src/claude.ts` | Claude calls (streaming, instructions, photo translation, errors) |
| `src/stt.ts` | Speech-to-text (Groq or OpenAI; same request format) |
| `src/wav.ts` | Wraps raw 16 kHz mic audio in a WAV file |
| `src/main.ts`, `index.html` | Phone page: settings, live preview, history |
| `app.json` | Even Hub manifest: permissions and the list of allowed sites |
