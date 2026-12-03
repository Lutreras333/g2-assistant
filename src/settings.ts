import { DEFAULT_MODEL } from './claude';

export interface Settings {
  anthropicKey: string;
  sttProvider: string; // 'groq' | 'openai'
  sttKey: string;
  model: string;
  sttModel: string; // empty = the provider's default
  sttLanguage: string; // ISO code the user speaks ('en', 'es', 'ja'), or 'auto' to let Whisper guess
  autoListen: string; // 'on' | 'off': listen right away when opened from the glasses menu
  mic: string; // 'glasses' | 'phone': the phone's mic, or earbuds / a mic connected to the phone
  styleNotes: string; // your own instructions, sent with every question (e.g. a code style); empty = none
}

export const DEFAULT_SETTINGS: Settings = {
  anthropicKey: '',
  sttProvider: 'groq',
  sttKey: '',
  model: DEFAULT_MODEL,
  sttModel: '',
  sttLanguage: 'en',
  autoListen: 'on',
  mic: 'glasses',
  styleNotes: '',
};

/** The part of the Even bridge used for storage (kept on the phone by the Even app). */
export interface SettingsStore {
  getLocalStorage(key: string): Promise<string>;
  setLocalStorage(key: string, value: string): Promise<boolean>;
}

const PREFIX = 'g2assistant.';
const KEYS = Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[];

export async function loadSettings(store: SettingsStore): Promise<Settings> {
  const settings = { ...DEFAULT_SETTINGS };
  for (const key of KEYS) {
    const value = (await store.getLocalStorage(PREFIX + key).catch(() => '')) ?? '';
    if (value.trim()) settings[key] = value.trim();
  }
  return settings;
}

export async function saveSettings(store: SettingsStore, settings: Settings): Promise<boolean> {
  const results = await Promise.all(KEYS.map((key) => store.setLocalStorage(PREFIX + key, settings[key].trim())));
  return results.every(Boolean);
}
