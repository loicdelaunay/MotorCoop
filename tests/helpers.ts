import { Builder } from '../src/shared/levels/builder';
import type { LevelDef, LevelKind } from '../src/shared/types';

export const testLevel = (f: (b: Builder) => void, kind: LevelKind = 'race', o: Partial<LevelDef> = {}): LevelDef => {
  const b = new Builder();
  f(b);
  return {
    ...b.build({
      id: 'test',
      world: 'docks',
      index: 1,
      kind,
      name: { fr: '', en: '' },
      hint: { fr: '', en: '' },
      spawn: [0, 0],
      finish: { x: 900, y: -20, w: 6, h: 60 },
      killY: -8,
      medals: { gold: 1, silver: 2, bronze: 3 },
    }),
    ...o,
  };
};
