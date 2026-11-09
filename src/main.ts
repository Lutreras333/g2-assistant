import { waitForEvenAppBridge } from '@evenrealities/even_hub_sdk';
import { AssistantApp, IDLE_TEXT, MENU_ITEMS, type LogEntry } from './app';
import { mockBackend, realBackend } from './backend';
import { parseAnswer } from './answer';
import { ask, describeClaudeError, makeClient, questionMessage, replyText } from './claude';
import { GlassesView } from './glasses';
import { DEFAULT_SETTINGS, loadSettings, saveSettings, type Settings } from './settings';

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
// Open with ?mock to test the whole flow with canned answers and no API calls.
const MOCK = new URLSearchParams(location.search).has('mock');
const FIELDS = Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[];

function fillForm(settings: Settings): void {
  for (const key of FIELDS) byId<HTMLInputElement | HTMLSelectElement>(key).value = settings[key];
}

function readForm(): Settings {
  const settings = { ...DEFAULT_SETTINGS };
  for (const key of FIELDS) {
    const value = byId<HTMLInputElement | HTMLSelectElement>(key).value.trim();
    if (value) settings[key] = value;
  }
  return settings;
}

function addLog(entry: LogEntry): void {
  byId('empty').hidden = true;
  const item = document.createElement('li');
  if (entry.kind === 'error') item.className = 'error';
  const title = document.createElement('div');
  title.className = 'q';
  title.textContent = entry.title;
  const body = document.createElement('div');
  body.className = 'a';
  body.textContent = entry.body;
  const time = document.createElement('time');
  time.textContent = entry.at.toLocaleTimeString();
  item.append(title, body, time);
  byId('log').prepend(item);
}

async function boot(): Promise<void> {
  const status = byId('status');
  const saveStatus = byId('saveStatus');
  const waiting = setTimeout(() => {
    status.textContent = 'Waiting for the Even app. Open this page from the Even app (dev mode) or the simulator.';
  }, 4000);
  const bridge = await waitForEvenAppBridge();
  clearTimeout(waiting);

  let settings = await loadSettings(bridge);
  fillForm(settings);

  byId<HTMLFormElement>('settings').addEventListener('submit', async (event) => {
    event.preventDefault();
    settings = readForm();
    const saved = await saveSettings(bridge, settings);
    saveStatus.textContent = saved ? 'Saved.' : 'Could not save.';
  });

  byId('testClaude').addEventListener('click', async () => {
    const key = byId<HTMLInputElement>('anthropicKey').value.trim();
    const model = byId<HTMLInputElement>('model').value.trim() || DEFAULT_SETTINGS.model;
    if (!key) {
      saveStatus.textContent = 'Enter a Claude key first.';
      return;
    }
    saveStatus.textContent = 'Testing...';
    try {
      const reply = await ask(makeClient(key), model, [questionMessage('What is 2 plus 2?', 'brief')], {
        effort: 'low',
        onText: () => {},
      });
      saveStatus.textContent = `Works. Asked "What is 2 plus 2?", Claude answered: ${parseAnswer(replyText(reply)).answer.slice(0, 40)}`;
    } catch (err) {
      saveStatus.textContent = describeClaudeError(err) ?? String(err);
    }
  });

  const preview = byId('preview');
  const view = new GlassesView(bridge, (content) => {
    preview.textContent = content;
  });
  const mock = MOCK ? mockBackend() : null;
  const app = new AssistantApp(bridge, view, () => mock ?? realBackend(settings), addLog);
  bridge.onEvenHubEvent((event) => app.handleEvent(event));

  const started = await view.init(MOCK ? `MOCK MODE: no API calls\n${IDLE_TEXT}` : IDLE_TEXT, MENU_ITEMS);
  if (!started) {
    status.textContent = 'Could not start the glasses display. Are the glasses connected?';
    return;
  }
  status.textContent = MOCK
    ? 'Connected. Mock mode: canned answers, no API calls.'
    : settings.anthropicKey && settings.sttKey
      ? 'Connected to the glasses.'
      : 'Connected. Add your API keys in Settings below.';
}

boot().catch((err) => {
  console.error(err);
  byId('status').textContent = `Startup failed: ${err instanceof Error ? err.message : String(err)}`;
});
