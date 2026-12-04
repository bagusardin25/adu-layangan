import './styles/theme.css';
import './styles/base.css';
import './styles/game.css';

import { requestExpandedMode } from '@devvit/web/client';
import { Fragment, type ReactNode, useEffect, useMemo, useState } from 'react';
import { dayLabel, dayNumber } from '../shared/days.ts';
import { kampungNews } from '../shared/kampung.ts';
import { nameOf } from '../shared/kite.ts';
import { skyForDay } from '../shared/sim/sky.ts';
import { Arena } from './arena/Arena.tsx';
import { lookOf } from './arena/design.ts';
import { loadMood } from './arena/mood.ts';
import { Wordmark } from './bits.tsx';
import { loadFight } from './lib/fight.ts';
import type { FightView } from './lib/fight.ts';
import { skyBrief, windLabel } from './lib/labels.ts';
import { mount } from './lib/mount.tsx';
import { quickProfile } from './lib/profile.ts';

/** The card in the feed: the day's sky playing itself, and one way in. */
export function Splash() {
  const [clockDay] = useState(() => dayNumber(Date.now()));
  const fallback = useMemo(() => skyForDay(clockDay), [clockDay]);
  const [fight, setFight] = useState<FightView | null>(null);
  /** Every try for today's fight failed: the card keeps the day's wind and drops the wait. */
  const [failed, setFailed] = useState(false);
  const sky = fight?.sky ?? fallback;
  /** The server's day once it answers: a phone's clock can be wrong. */
  const day = fight?.day ?? clockDay;
  const [mood] = useState(loadMood);
  const [player] = useState(() => {
    const p = quickProfile();
    return { look: lookOf(p.design), name: nameOf(p.name) };
  });

  useEffect(() => {
    let current = true;
    loadFight()
      .then((view) => {
        if (current) setFight(view);
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, []);

  const king = fight?.king;
  const fliers = fight?.fliers ?? 0;
  const brief = skyBrief(sky);

  return (
    <main className="splash">
      <Arena sky={sky} mode="attract" mood={mood} player={player} />
      <div className="splash__overlay">
        <div>
          <Wordmark />
          <p className="splash__pitch">Fly your kite. Cut their strings.</p>
        </div>
        <div className="splash__foot">
          {/* Three short lines, so none is cut in two on a phone: the day, its king, its crowd. */}
          <div className="splash__news">
            <Line
              parts={[
                `Day ${day}`,
                dayLabel(day),
                <strong>{brief.title}</strong>,
              ]}
            />
            <Line
              parts={[king ? `Raja Langit ${king.name}` : windLabel(sky.windX)]}
            />
            <Line
              parts={
                fight
                  ? [
                      fliers === 0
                        ? 'Be the first to fly'
                        : `${fliers} ${fliers === 1 ? 'flyer' : 'flyers'} today`,
                      fight.kampungs ? kampungNews(fight.kampungs) : null,
                    ]
                  : [
                      failed
                        ? 'A new sky every day at 00:00 UTC'
                        : 'Raising today’s sky…',
                    ]
              }
            />
          </div>
          <button
            type="button"
            className="btn btn--primary"
            onClick={(e) => requestExpandedMode(e.nativeEvent, 'game')}
          >
            Play
          </button>
        </div>
      </div>
    </main>
  );
}

/**
 * One line under the sky. Where a card is too narrow for it, it breaks between two parts and
 * never inside one, and the dot stays with the part before it.
 */
function Line({ parts }: { parts: ReactNode[] }) {
  const shown = parts.filter((part) => part !== null && part !== '');
  return (
    <p className="splash__meta">
      {shown.map((part, i) => (
        <Fragment key={i}>
          <span>
            {part}
            {i < shown.length - 1 && ' ·'}
          </span>{' '}
        </Fragment>
      ))}
    </p>
  );
}

mount(<Splash />);
