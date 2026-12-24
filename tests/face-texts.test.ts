import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { missingKeys, setLang, t } from '../src/client/i18n';
import '../src/client/face/texts';

const dir = new URL('../src/client/face/', import.meta.url);
const code = readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && f !== 'texts.ts').map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n');

describe('textes de la cabine', () => {
  it('existent dans les deux langues', () => {
    expect(missingKeys().filter((k) => k.includes('face.'))).toEqual([]);
  });
  it('chaque clé écrite en toutes lettres dans le code existe', () => {
    Object.assign(globalThis, { document: { documentElement: {} } });
    const keys = new Set([...code.matchAll(/['"`](face\.[a-z0-9.]*[a-z0-9])['"`]/g)].map((m) => m[1]));
    expect(keys.size).toBeGreaterThan(25);
    for (const lang of ['fr', 'en'] as const) {
      setLang(lang);
      for (const k of keys) expect(t(k), `${lang} ${k}`).not.toBe(k);
    }
  });
});
