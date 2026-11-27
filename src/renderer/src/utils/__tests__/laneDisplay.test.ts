import { describe, it, expect } from 'vitest';
import { laneKeys, mixerIds } from '@renderer/utils/sessionCore';
import en from '@renderer/locales/en.json';
import de from '@renderer/locales/de.json';
import es from '@renderer/locales/es.json';

const LOCALES: Record<string, Record<string, string>> = {
  en: en.session.lanes,
  de: de.session.lanes,
  es: es.session.lanes
};

describe('the locale names every lane', () => {
  it.each(Object.keys(LOCALES))(
    '%s has a distinct name for each, so a row cannot be mistaken for another',
    (locale) => {
      for (const mixerId of mixerIds()) {
        for (const scope of ['deck', 'master'] as const) {
          const keys = laneKeys(mixerId, scope);
          const names = keys.map((key) => LOCALES[locale][key]);
          keys.forEach((key, index) => {
            expect(names[index], `no name for ${key} on ${mixerId}`).toBeTruthy();
          });
          expect(new Set(names).size, `${scope} lanes on ${mixerId}`).toBe(names.length);
        }
      }
    }
  );
});
