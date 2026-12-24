import { useEffect, useState } from 'preact/hooks';
import type { ScoreEntry } from '@shared/api';
import { BIKES } from '@shared/bikes';
import { formatTicks } from '@shared/progress';
import type { LevelDef } from '@shared/types';
import { t, tr } from '../../i18n';
import { ghost, scores } from '../api';
import { Backdrop } from '../Backdrop';
import { mode, rival, selected } from '../flow';
import { IconCheck, IconGhost } from '../icons';
import { Bar, Btn, Screen, Scroll, toast } from '../kit';
import { back, route } from '../nav';

const faults = (n: number) => t(n === 0 ? 'board.faults0' : n === 1 ? 'board.faults1' : 'board.faults', { n });

/** Meilleurs temps d'un niveau. En solo sur une course, chaque ligne propose d'affronter ce fantôme. */
export function Board({ level, limit = 50 }: { level: LevelDef; limit?: number }) {
  const [list, setList] = useState<ScoreEntry[] | 'loading' | 'failed'>('loading');
  const [busy, setBusy] = useState<string | null>(null);
  const [round, retry] = useState(0);
  const canRace = mode.value === 'solo' && level.kind === 'race';

  useEffect(() => {
    let alive = true;
    setList('loading');
    scores(level).then(
      (l) => alive && setList(l),
      () => alive && setList('failed'),
    );
    return () => {
      alive = false;
    };
  }, [level, round]);

  const pick = async (e: ScoreEntry) => {
    setBusy(e.id);
    try {
      rival.value = await ghost(e.id);
      if (route.value === 'board') back();
    } catch {
      toast(t('board.ghost.fail'), true);
    } finally {
      setBusy(null);
    }
  };

  if (list === 'loading') return <p class="board-note quiet">{t('ui.loading')}</p>;
  if (list === 'failed')
    return (
      <p class="board-note quiet">
        {t('board.fail')}{' '}
        <button type="button" class="link" onClick={() => retry(round + 1)}>
          {t('board.retry')}
        </button>
      </p>
    );
  if (!list.length) return <p class="board-note quiet">{t('board.empty')}</p>;
  const chosen = rival.value !== 'off' ? rival.value?.id : null;
  return (
    <Scroll class="board-scroll">
      <ol class="board">
        {list.slice(0, limit).map((e, i) => (
          <li key={e.id}>
            <span class="board-rank stencil num">{i + 1}</span>
            <span class="board-who">
              <b>{e.names.join(', ')}</b>
              <small class="quiet">
                {e.bikes.map((b) => BIKES[b]?.name ?? b).join(', ')}, {faults(e.faults)}
              </small>
            </span>
            <span class="board-time num">{formatTicks(e.ticks)}</span>
            {canRace && (
              <Btn
                class="icon-only"
                paint={chosen === e.id ? 'mist' : 'steel2'}
                disabled={busy !== null}
                aria-pressed={chosen === e.id}
                aria-label={chosen === e.id ? t('board.ghost.on') : t('board.ghost.of', { name: e.names[0] })}
                title={t('board.ghost')}
                onClick={() => void pick(e)}
              >
                {chosen === e.id ? <IconCheck /> : <IconGhost />}
              </Btn>
            )}
          </li>
        ))}
      </ol>
    </Scroll>
  );
}

export function BoardScreen() {
  const level = selected.value;
  return (
    <Screen name="board" label={t('board.title')}>
      <Backdrop dim={0.8} />
      <Bar title={`${t('board.title')}, ${tr(level.name)}`} />
      <div class="board-page plate">
        <Board level={level} />
      </div>
    </Screen>
  );
}
