import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, loadSettings, saveSettings, type SettingsStore } from '../src/settings';

function memoryStore(): SettingsStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    async getLocalStorage(key) {
      return data.get(key) ?? '';
    },
    async setLocalStorage(key, value) {
      data.set(key, value);
      return true;
    },
  };
}

describe('settings', () => {
  it('start with no style notes: nothing personal ships in the app', async () => {
    expect(DEFAULT_SETTINGS.styleNotes).toBe('');
    expect((await loadSettings(memoryStore())).styleNotes).toBe('');
  });

  it('keep the style notes on the phone, line breaks and all', async () => {
    const store = memoryStore();
    const notes = 'Answer in Spanish.\n- Indent code with tabs.\n- Sizes are a #define.';
    expect(await saveSettings(store, { ...DEFAULT_SETTINGS, styleNotes: `\n${notes}  ` })).toBe(true);
    expect(store.data.get('g2assistant.styleNotes')).toBe(notes);
    expect((await loadSettings(store)).styleNotes).toBe(notes);
  });

  it('fall back to the defaults for anything not saved', async () => {
    const store = memoryStore();
    await store.setLocalStorage('g2assistant.mic', 'phone');
    expect(await loadSettings(store)).toEqual({ ...DEFAULT_SETTINGS, mic: 'phone' });
  });
});
