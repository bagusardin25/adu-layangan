import './styles/theme.css';
import './styles/base.css';
import './styles/game.css';

import { navigateTo } from '@devvit/web/client';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { answeredCard } from '../shared/card.ts';
import { dayLabel, dayNumber } from '../shared/days.ts';
import { keepOwned, nameOf } from '../shared/kite.ts';
import type { Profile } from '../shared/kite.ts';
import { downedBy } from '../shared/sim/hazards.ts';
import { lessonSky } from '../shared/sim/lesson.ts';
import type { Taps } from '../shared/sim/match.ts';
import {
  PLAYER_ID,
  POINTS,
  ROUND_TICKS,
  TICKS_PER_SECOND,
} from '../shared/sim/types.ts';
import type { EndReason, HazardKind, Match, Sky } from '../shared/sim/types.ts';
import type { DailyQuestion, Poll } from '../shared/thread.ts';
import { Arena } from './arena/Arena.tsx';
import { ghostLook, lookOf, rivalLook, skyLook } from './arena/design.ts';
import { loadMood, MOODS, moodTripMs, saveMood } from './arena/mood.ts';
import type { Mood } from './arena/mood.ts';
import { Coin, LogIn, Wordmark } from './bits.tsx';
import { KiteThumb } from './kite-art.tsx';
import { loadFight } from './lib/fight.ts';
import type { FightView } from './lib/fight.ts';
import {
  noteEnd,
  noteLesson,
  noteProgress,
  noteReady,
  noteShare,
  noteStart,
} from './lib/journey.ts';
import { skyBrief, STYLE_NOTE, windLabel } from './lib/labels.ts';
import { mount } from './lib/mount.tsx';
import { useReducedMotion } from './lib/prefs.ts';
import { useCollection } from './lib/collection.ts';
import { ACTS_AS_PLAYER, sameAccount } from './lib/approval.ts';
import { useKampung } from './lib/kampung.ts';
import type { KampungView } from './lib/kampung.ts';
import { loggedIn, useProfile } from './lib/profile.ts';
import { reportProblem } from './lib/report.ts';
import { useSubscribe } from './lib/subscribe.ts';
import type { SubscribeState } from './lib/subscribe.ts';
import { useWallet } from './lib/wallet.ts';
import type { RoundAnswer, ShareAnswer, WalletView } from './lib/wallet.ts';
import { ContestSheet } from './contest-ui.tsx';
import { KampungBar, KampungSheet } from './kampung-ui.tsx';
import { useContest } from './lib/contest.ts';
import { Workshop } from './workshop.tsx';
import { kampungNews, kampungOf } from '../shared/kampung.ts';

const LESSON_KEY = 'adu-layangan:lesson';

function lessonDone(): boolean {
  try {
    return window.localStorage.getItem(LESSON_KEY) === '1';
  } catch {
    return false;
  }
}

type Phase =
  | { name: 'ready' }
  | { name: 'flying' }
  /**
   * The player's kite is down but the rivals fly on. `watching`: the player chose to watch
   * them. `nothingLeft`: their fight is over too.
   */
  | {
      name: 'down';
      match: Match;
      taps: Taps;
      watching: boolean;
      nothingLeft: boolean;
    }
  | { name: 'over'; match: Match; taps: Taps };

export function Game() {
  const [clockDay] = useState(() => dayNumber(Date.now()));
  const practice = useMemo(() => lessonSky(), []);
  /** True once the practice flight has been finished or skipped. */
  const [taught, setTaught] = useState(lessonDone);
  const [fight, setFight] = useState<FightView | null>(null);
  /** Every try for today's sky failed: the player is offered another. */
  const [fightFailed, setFightFailed] = useState(false);
  /** Counts the player's asks for today's sky, so asking again fetches it again. */
  const [fightTry, setFightTry] = useState(0);
  const sky = fight?.sky ?? null;
  /** The day of the sky being flown, as the server counts it: a phone's clock can be wrong. */
  const day = fight?.day ?? clockDay;
  const [round, setRound] = useState(0);
  const [phase, setPhase] = useState<Phase>({ name: 'ready' });
  const [best, setBest] = useState(0);
  const [mood, setMood] = useState<Mood>(loadMood);
  /** Hides the ready UI briefly when switching time of day so the full sky is visible. */
  const [peeking, setPeeking] = useState(false);
  const peekTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (peekTimer.current !== null) window.clearTimeout(peekTimer.current);
    },
    []
  );
  const pickMood = (next: Mood) => {
    const trip = moodTripMs(mood, next);
    setMood(next);
    saveMood(next);
    if (peekTimer.current !== null) window.clearTimeout(peekTimer.current);
    setPeeking(true);
    peekTimer.current = window.setTimeout(
      () => {
        setPeeking(false);
        peekTimer.current = null;
      },
      trip > 0 ? trip + 1000 : 1400
    );
  };
  const { profile, save } = useProfile();
  const { wallet, buy, submitRound, share } = useWallet();
  const collection = useCollection();
  const kampung = useKampung();
  const subscription = useSubscribe();
  /** The kampung sheet is open. */
  const [picking, setPicking] = useState(false);
  const contest = useContest();
  /** The kite contest sheet is open. */
  const [contesting, setContesting] = useState(false);
  useEffect(() => {
    noteReady();
  }, []);
  useEffect(() => {
    let current = true;
    loadFight()
      .then((view) => {
        if (current) setFight(view);
      })
      .catch(() => {
        if (current) setFightFailed(true);
      });
    return () => {
      current = false;
    };
  }, [fightTry]);
  const askForFight = () => {
    setFightFailed(false);
    setFightTry((n) => n + 1);
  };
  /** What the server said about the last round: its coins. Undefined while it is counting. */
  const [answer, setAnswer] = useState<RoundAnswer | null | undefined>(
    undefined
  );
  /** The kite being changed in the workshop, while it is open. */
  const [draft, setDraft] = useState<Profile | null>(null);
  const shown = draft ?? profile;
  const player = useMemo(
    () => ({ look: lookOf(shown.design), name: nameOf(shown.name) }),
    [shown]
  );
  const closeWorkshop = () => {
    // Anything only tried on goes back to what the player had.
    if (draft)
      save({
        ...draft,
        design: keepOwned(draft.design, profile.design, wallet?.owned ?? []),
      });
    setDraft(null);
  };

  const finishLesson = () => {
    try {
      window.localStorage.setItem(LESSON_KEY, '1');
    } catch {
      // The lesson can be shown again next visit.
    }
    setTaught(true);
    setPhase({ name: 'ready' });
  };

  const showResult = () =>
    setPhase((p) =>
      p.name === 'down' ? { name: 'over', match: p.match, taps: p.taps } : p
    );

  const playing = taught ? sky : practice;
  const sheetOpen = draft !== null || picking || contesting;

  return (
    <main
      className="game"
      data-phase={phase.name}
      data-sheet={sheetOpen ? 'open' : undefined}
      data-peeking={peeking ? 'true' : undefined}
    >
      {playing && (
        <Arena
          key={`${taught ? 'sky' : 'lesson'}-${round}`}
          sky={playing}
          mode="play"
          mood={mood}
          player={player}
          practice={!taught}
          locked={sheetOpen}
          onStart={() => {
            if (peekTimer.current !== null) {
              window.clearTimeout(peekTimer.current);
              peekTimer.current = null;
            }
            setPeeking(false);
            if (taught) noteStart();
            else noteLesson();
            setPhase({ name: 'flying' });
          }}
          onProgress={(progress, action) => noteProgress(progress, action)}
          onEnd={(match, taps) => {
            if (!taught) {
              finishLesson();
              return;
            }
            noteEnd(
              match.cuts > 0 ||
                match.reason === 'time' ||
                match.reason === 'cleared',
              match.score
            );
            setBest((b) => Math.max(b, match.score));
            // The server replays the round from its taps and pays its coins.
            setAnswer(undefined);
            submitRound(day, taps)
              .then((reply) => {
                setAnswer(reply);
                kampung.setBoard(reply.kampungs);
                collection.addCaptured(reply.captured ?? []);
              })
              .catch(() => setAnswer(null));
            const down = match.reason === 'cut' || match.reason === 'crashed';
            setPhase(
              down
                ? {
                    name: 'down',
                    match,
                    taps,
                    watching: false,
                    nothingLeft: false,
                  }
                : { name: 'over', match, taps }
            );
          }}
          onWatchEnd={() =>
            setPhase((p) => {
              if (p.name !== 'down') return p;
              // Someone watching is taken to the result; someone still choosing is left to choose.
              return p.watching
                ? { name: 'over', match: p.match, taps: p.taps }
                : { ...p, nothingLeft: true };
            })
          }
        />
      )}
      {taught &&
        phase.name === 'ready' &&
        draft === null &&
        !picking &&
        !contesting &&
        sky && (
          <Ready
            sky={sky}
            day={day}
            king={fight?.king ?? null}
            fliers={fight?.fliers ?? 0}
            first={round === 0}
            mood={mood}
            peeking={peeking}
            onMood={pickMood}
            profile={profile}
            wallet={wallet}
            onCustomize={() => setDraft(profile)}
            kampung={kampung.view}
            onPickKampung={() => setPicking(true)}
            onContest={() => setContesting(true)}
            oldPost={
              fight?.todayPost &&
              fight.viewing !== null &&
              fight.viewing < fight.day
                ? {
                    day: fight.viewing,
                    today: fight.day,
                    link: fight.todayPost,
                  }
                : null
            }
          />
        )}
      {taught && phase.name === 'ready' && !sky && (
        <SkyWait failed={fightFailed} onRetry={askForFight} />
      )}
      {!taught && draft === null && (
        <Coach flying={phase.name === 'flying'} onSkip={finishLesson} />
      )}
      {taught && phase.name === 'flying' && (
        <p className="hint">Hold to pull · Let go to turn</p>
      )}
      {phase.name === 'down' && (
        <Down
          match={phase.match}
          watching={phase.watching}
          nothingLeft={phase.nothingLeft}
          onWatch={() =>
            setPhase((p) => (p.name === 'down' ? { ...p, watching: true } : p))
          }
          onResult={showResult}
        />
      )}
      {contesting && (
        <ContestSheet
          view={contest.view}
          load={contest.load}
          onEnter={contest.enter}
          myLook={lookOf(profile.design)}
          onDone={() => setContesting(false)}
        />
      )}
      {picking && (
        <KampungSheet
          view={kampung.view}
          onJoin={kampung.join}
          onFlair={kampung.wearFlair}
          onDone={() => setPicking(false)}
        />
      )}
      {draft !== null && (
        <Workshop
          profile={draft}
          wallet={wallet}
          captured={collection.items}
          canKeep={loggedIn()}
          onChange={setDraft}
          onBuy={buy}
          onDone={closeWorkshop}
        />
      )}
      {phase.name === 'over' && (
        <Result
          day={day}
          match={phase.match}
          best={best}
          answer={answer}
          guest={!loggedIn()}
          me={kampung.view.name}
          share={share}
          subscription={subscription}
          onAgain={() => {
            setRound((r) => r + 1);
            setPhase({ name: 'ready' });
          }}
        />
      )}
    </main>
  );
}

function Ready({
  sky,
  day,
  king,
  fliers,
  first,
  mood,
  peeking,
  onMood,
  profile,
  wallet,
  onCustomize,
  kampung,
  onPickKampung,
  onContest,
  oldPost,
}: {
  sky: Sky;
  day: number;
  king: { name: string; score: number; seed: boolean } | null;
  fliers: number;
  first: boolean;
  mood: Mood;
  peeking: boolean;
  onMood: (mood: Mood) => void;
  profile: Profile;
  wallet: WalletView | null;
  onCustomize: () => void;
  kampung: KampungView;
  onPickKampung: () => void;
  onContest: () => void;
  /** Open in an older day's post: that day, today, and a link to today's post. */
  oldPost: { day: number; today: number; link: string } | null;
}) {
  const mine = kampung.kampung ? kampungOf(kampung.kampung) : null;
  const brief = skyBrief(sky);
  return (
    <div
      className="overlay overlay--ready"
      data-peeking={peeking ? 'true' : undefined}
    >
      <div className="ready__head">
        <Wordmark />
        <p className="ready__day">
          Day {day} · {dayLabel(day)} · {windLabel(sky.windX)}
        </p>
        <p className="sky-twist">
          <strong>{brief.title}</strong> · {brief.detail}
        </p>
        {oldPost && (
          <button
            type="button"
            className="old-post"
            onClick={() => navigateTo(oldPost.link)}
          >
            This is Day {oldPost.day}’s post. Today’s sky is in Day{' '}
            {oldPost.today}’s post ›
          </button>
        )}
        {/* One sheet of kite paper: you, your kampung, and who is in today's sky. */}
        <div className="paper ready__card">
          <div className="me">
            <KiteThumb look={lookOf(profile.design)} size={34} mine />
            <p className="me__who">
              <span>{mine ? `Flying for ${mine.short}` : 'Your kite'}</span>
              <strong>{nameOf(profile.name)}</strong>
            </p>
            <button
              type="button"
              className="btn me__edit"
              onClick={onCustomize}
            >
              Customize
            </button>
          </div>
          {wallet &&
            (wallet.guest ? (
              <p className="purse purse--guest">
                <span>Log in to Reddit to earn coins.</span>
                <LogIn />
              </p>
            ) : (
              <p className="purse">
                <span className="coins">
                  <Coin size={15} />
                  {wallet.coins}
                </span>
                {wallet.spoolsLeft > 0
                  ? `${wallet.spoolsLeft} of 3 scored flights left (best counts)`
                  : 'All 3 scored flights used · Practice mode'}
              </p>
            ))}
          <Kampungs view={kampung} fliers={fliers} onPick={onPickKampung} />
          <Rivals sky={sky} king={king} onContest={onContest} />
        </div>
        <div className="sky-pick" role="group" aria-label="Time of day">
          {MOODS.map((m) => (
            <button
              key={m.id}
              type="button"
              className="sky-pick__btn"
              aria-pressed={m.id === mood}
              onClick={() => onMood(m.id)}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      <div className="how">
        {first && (
          <p className="how__keys">
            <span>
              <b>Hold</b> = Dart
            </span>
            <span>
              <b>Release</b> = Steer
            </span>
          </p>
        )}
        <p className="how__go">Press and hold to launch</p>
        <Report day={day} />
      </div>
    </div>
  );
}

/** The day's kampung points on the ready screen, and the way to pick or change kampung. */
function Kampungs({
  view,
  fliers,
  onPick,
}: {
  view: KampungView;
  fliers: number;
  onPick: () => void;
}) {
  return (
    <section className="kampungs" aria-label="Kampungs today">
      <p className="kampungs__head">
        <span>{kampungNews(view.board) ?? 'Kampungs today'}</span>
        <span>
          {fliers === 0
            ? 'Be the first to fly'
            : `${fliers} ${fliers === 1 ? 'flyer' : 'flyers'}`}
        </span>
      </p>
      <KampungBar board={view.board} mine={view.kampung} />
      {!view.guest && (
        <button
          type="button"
          className={
            view.kampung
              ? 'btn btn--quiet kampungs__pick'
              : 'btn kampungs__pick kampungs__pick--first'
          }
          onClick={onPick}
        >
          {view.kampung ? 'Change kampung' : 'Fly for a kampung'}
        </button>
      )}
    </section>
  );
}

/** Raja Langit up front; the rest of the sky folded into one line until opened. */
function Rivals({
  sky,
  king,
  onContest,
}: {
  sky: Sky;
  king: { name: string; score: number; seed: boolean } | null;
  /** Opens the contest that chooses the kite Raja Langit flies. */
  onContest: () => void;
}) {
  const ghosts = sky.ghosts ?? [];
  const raja = ghosts.find((g) => g.kind === 'king');
  const others = [
    ...ghosts
      .filter((g) => g.kind !== 'king')
      .map((g) => ({
        key: g.id,
        look: ghostLook(g),
        name: g.name,
        note: 'A recorded flight',
      })),
    ...sky.rivals.map((r) => ({
      key: r.name,
      look: rivalLook(r),
      name: r.name,
      note: STYLE_NOTE[r.style],
    })),
  ];
  return (
    <div className="rivals">
      {raja && (
        <button type="button" className="rival rival--king" onClick={onContest}>
          <KiteThumb look={ghostLook(raja)} size={26} />
          <span>
            <strong className="rival__name">Raja Langit {raja.name}</strong>
            <span className="rival__about">
              {king?.seed ? 'Kampung champion' : 'Yesterday’s best'},{' '}
              {raja.score}. Cut for 300.
            </span>
            <span className="rival__contest">
              {raja.chosen
                ? `u/${raja.chosen.by}’s kite, voted in ›`
                : 'Vote for tomorrow’s kite ›'}
            </span>
          </span>
        </button>
      )}
      {others.length > 0 && (
        <details className="rivals__more">
          <summary>
            <span className="rivals__thumbs" aria-hidden="true">
              {others.map((o) => (
                <KiteThumb key={o.key} look={o.look} size={18} />
              ))}
            </span>
            {others.length} more in the sky
          </summary>
          <ul>
            {others.map((o) => (
              <li key={o.key} className="rival">
                <KiteThumb look={o.look} size={26} />
                <p>
                  <strong>{o.name}</strong> <span>{o.note}</span>
                </p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

const TITLES: Record<EndReason, [string, string]> = {
  cut: ['Layangan putus bro!', 'String snapped.'],
  crashed: ['Nyangkut mas bro!', 'Snagged on the roofs.'],
  time: ['Still flying!', 'Made it to the bell.'],
  cleared: ['Langit bersih GG!', 'Cleared the whole sky.'],
};

/** A crash that a daily hazard caused, named after what the kite hit. */
const HAZARD_TITLES: Record<HazardKind, [string, string]> = {
  pole: ['Nyangkut tiang bro!', 'Snagged on a power pole.'],
  palm: ['Nyangkut kelapa bro!', 'Tangled in a palm.'],
  bird: ['Disambar burung bro!', 'A bird snapped your string.'],
};

/** The headline and line under it for how the round ended. */
function titleOf(match: Match, fallback: EndReason): [string, string] {
  const hazard = downedBy(match);
  return hazard ? HAZARD_TITLES[hazard] : TITLES[match.reason ?? fallback];
}

/** The kite that cut the player's string, if one did. */
function killerOf(match: Match): Match['kites'][number] | null {
  const cut = match.events.find(
    (e) => e.type === 'cut' && e.victim === PLAYER_ID
  );
  return cut && cut.type === 'cut' ? (match.kites[cut.by] ?? null) : null;
}

/**
 * The player's kite is down, but the sky is not empty: stay and watch the rivals fight it out,
 * or go to the result. Small and low on the screen, so the sky stays in view.
 */
function Down({
  match,
  watching,
  nothingLeft,
  onWatch,
  onResult,
}: {
  match: Match;
  watching: boolean;
  nothingLeft: boolean;
  onWatch: () => void;
  onResult: () => void;
}) {
  const [title, sub] = titleOf(match, 'cut');
  const killer = killerOf(match)?.name ?? null;

  if (watching) {
    return (
      <div className="overlay overlay--down">
        <p className="watching">
          Watching the others
          <button type="button" className="btn btn--primary" onClick={onResult}>
            See result
          </button>
        </p>
      </div>
    );
  }

  return (
    <div className="overlay overlay--down">
      <section className="down" aria-live="polite">
        <h1 className="down__title">{title}</h1>
        <p className="down__sub">
          {killer ? `Cut by ${killer}.` : sub}{' '}
          {nothingLeft ? 'The sky has gone quiet.' : 'The others fly on.'}
        </p>
        <div className="down__actions">
          {!nothingLeft && (
            <button type="button" className="btn" onClick={onWatch}>
              Watch the others
            </button>
          )}
          <button type="button" className="btn btn--primary" onClick={onResult}>
            See result
          </button>
        </div>
      </section>
    </div>
  );
}

/** The coins a round earned, as the server counted them. */
function Earned({
  answer,
  guest,
}: {
  answer: RoundAnswer | null | undefined;
  guest: boolean;
}) {
  if (guest)
    return (
      <>
        <p className="earned__note">
          Log in to Reddit to earn coins and share your flight.
        </p>
        <LogIn />
      </>
    );
  if (answer === undefined)
    return <p className="earned__note">Counting your coins…</p>;
  if (answer === null)
    return (
      <p className="earned__note">
        Coins could not be counted right now. Your round still stands.
      </p>
    );
  if (!answer.counted)
    return (
      <p className="earned__note">
        Practice flight: coins come from your first 3 flights each day.
      </p>
    );
  if (answer.coins.earned === 0)
    return (
      <p className="earned__note">
        No coins this flight. Cut a kite or last the round to earn some.
      </p>
    );
  return (
    <p className="earned__total">
      <Coin size={18} />+{answer.coins.earned} coins
    </p>
  );
}

/** Where a scored flight's points went: the player's kampung, and how the day stands. */
function KampungLine({
  answer,
  guest,
}: {
  answer: RoundAnswer | null | undefined;
  guest: boolean;
}) {
  if (!answer || guest || !answer.counted) return null;
  if (!answer.kampung)
    return (
      <p className="earned__note">
        Pick a kampung so your next flight counts for a side.
      </p>
    );
  const place = kampungOf(answer.kampung);
  const [top, next] = answer.kampungs.today;
  const leading =
    top?.id === answer.kampung &&
    top.points > 0 &&
    (next?.points ?? 0) < top.points;
  const news = leading ? 'in the lead today' : kampungNews(answer.kampungs);
  const gain =
    answer.score > 0
      ? `+${answer.score} for ${place.label}`
      : `No points for ${place.label} this time`;
  return (
    <p
      className="result__kampung"
      style={{ '--kampung': place.colour } as CSSProperties}
    >
      <span className="kampung-dot" aria-hidden="true" />
      <strong>{gain}</strong>
      {news && <span className="result__news">{news}</span>}
    </p>
  );
}

/** A number that runs up from zero to `to` when it first appears. */
function useCountUp(to: number, ms: number, still: boolean): number {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (still) return;
    let raf = 0;
    const start = performance.now();
    const tick = (t: number) => {
      const f = Math.min(1, (t - start) / ms);
      setShown(Math.round(to * (1 - Math.pow(1 - f, 3))));
      if (f < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to, ms, still]);
  return still ? to : shown;
}

const CONFETTI = [
  '#FFB347',
  '#FFE08A',
  '#E0402E',
  '#FFF6E8',
  '#3FB8A8',
  '#B58BE8',
];

/** Scraps of kite paper falling over the result card when the sky was cleared. */
function Confetti() {
  return (
    <div className="confetti" aria-hidden="true">
      {Array.from({ length: 36 }, (_, i) => (
        <span
          key={i}
          style={
            {
              left: `${(i * 37 + 11) % 100}%`,
              background: CONFETTI[i % CONFETTI.length],
              '--delay': `${((i * 53) % 90) * 10}ms`,
              '--fall': `${1700 + ((i * 71) % 12) * 100}ms`,
              '--drift': `${((i * 29) % 80) - 40}px`,
              '--spin': `${360 + ((i * 97) % 5) * 180}deg`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

/** While today's sky is on its way; if it never comes, a way to ask for it again. */
function SkyWait({
  failed,
  onRetry,
}: {
  failed: boolean;
  onRetry: () => void;
}) {
  if (!failed)
    return (
      <p className="hint hint--wait" role="status">
        Raising today’s sky…
      </p>
    );
  return (
    <div className="overlay overlay--wait">
      <section className="paper sky-wait" role="alert">
        <h1 className="sky-wait__title">Today’s sky didn’t load</h1>
        <p className="sky-wait__sub">Check your connection, then try again.</p>
        <button type="button" className="btn btn--primary" onClick={onRetry}>
          Try again
        </button>
      </section>
    </div>
  );
}

/** The first flight: one line of steering, the nose arrow, and a way to skip. */
function Coach({ flying, onSkip }: { flying: boolean; onSkip: () => void }) {
  return (
    <div className="coach">
      <p className="coach__keys">
        <span>Hold = Dart</span>
        <span>Release = Steer</span>
      </p>
      {!flying && (
        <p className="coach__note">
          Follow the nose arrow and saw through Si Latih’s string. Unscored
          warm-up.
        </p>
      )}
      {!flying && <p className="coach__go">Press and hold to launch</p>}
      <button type="button" className="btn" onClick={onSkip}>
        Skip
      </button>
    </div>
  );
}

/** What the player reads beside the card before and after posting it. */
function shareNote(reply: ShareAnswer): string {
  if (reply.posted) {
    const by = reply.postedBy;
    if (!by) return 'Posted under today’s thread.';
    return sameAccount(by, reply.as)
      ? `Posted under today’s thread as u/${by}.`
      : `Posted under today’s thread from u/${by}. Reddit will post from your account once it approves this game.`;
  }
  if (reply.error) return reply.error;
  if (reply.canPost)
    return ACTS_AS_PLAYER
      ? `Posts publicly as u/${reply.as} under today’s thread.`
      : `Posts publicly under today’s thread as u/${reply.as}. Until Reddit approves this game, it may post from the game’s account instead.`;
  return 'Nothing is posted outside Reddit. Copy the card instead.';
}

/**
 * The question pinned in the day's thread, with its answers. The one the player picks opens
 * their card; picking it again takes it off. Answering is never needed to post.
 */
function AnswerPick({
  question,
  pick,
  disabled,
  onPick,
}: {
  question: DailyQuestion;
  pick: string | null;
  disabled: boolean;
  onPick: (answer: string | null) => void;
}) {
  const id = useId();
  return (
    <div className="ask" role="group" aria-labelledby={id}>
      <p className="ask__label">Today’s thread asks</p>
      <p className="ask__question" id={id}>
        {question.ask}
      </p>
      <div className="ask__answers">
        {question.answers.map((answer) => (
          <button
            key={answer}
            type="button"
            className="ask__answer"
            aria-pressed={pick === answer}
            disabled={disabled}
            onClick={() => onPick(pick === answer ? null : answer)}
          >
            {answer}
          </button>
        ))}
      </div>
    </div>
  );
}

/** How the day's flyers have answered, shown once the player's card is in the thread. */
function Answers({
  question,
  poll,
  mine,
}: {
  question: DailyQuestion;
  poll: Poll;
  mine: string | undefined;
}) {
  if (poll.total === 0) return null;
  const flyers = poll.total === 1 ? '1 flyer' : `${poll.total} flyers`;
  return (
    <div className="ask">
      <p className="ask__label">Today’s thread · {flyers} answered</p>
      <p className="ask__question">{question.ask}</p>
      <ul className="poll">
        {poll.answers.map((a) => (
          <li
            key={a.text}
            className="poll__row"
            data-mine={a.text === mine ? '' : undefined}
            style={{ '--share': `${a.percent}%` } as CSSProperties}
          >
            <span className="poll__text">
              {a.text}
              {a.text === mine && <span className="poll__you"> · you</span>}
            </span>
            <span className="poll__percent">{a.percent}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A quiet way to reach the subreddit's moderators, on the ready screen and the result card. */
function Report({ day }: { day: number }) {
  return (
    <button
      type="button"
      className="btn btn--quiet report"
      onClick={() => reportProblem(day)}
    >
      Report a problem
    </button>
  );
}

function Result({
  day,
  match,
  best,
  answer,
  guest,
  me,
  share,
  subscription,
  onAgain,
}: {
  day: number;
  match: Match;
  best: number;
  answer: RoundAnswer | null | undefined;
  guest: boolean;
  me: string | null;
  share: (confirm: boolean, answer?: string | null) => Promise<ShareAnswer>;
  subscription: SubscribeState;
  onAgain: () => void;
}) {
  const reason = match.reason ?? 'time';
  const [title, sub] = titleOf(match, 'time');
  const cut = match.events.filter(
    (e) => e.type === 'cut' && e.by === PLAYER_ID
  );
  const end = match.events.find((e) => e.type === 'end');
  const killer = killerOf(match);
  // The day's board keeps each player's best flight, so the rank belongs to that best, which is
  // not always this flight. A practice flight is never ranked itself.
  const place =
    answer?.counted === false
      ? 'Practice flight'
      : answer?.rank
        ? `Rank ${answer.rank} today`
        : 'Scored flight';
  /** Whose rank it is, when it is not this flight's. */
  const rankNote = !answer?.rank
    ? null
    : !answer.counted
      ? `rank ${answer.rank} today with your best (${answer.best})`
      : answer.score < answer.best
        ? `with your best (${answer.best})`
        : null;
  /** The rest of where the player stands, on one line. */
  const standing = [
    rankNote,
    answer && answer.streak > 1 ? `${answer.streak}-day streak` : null,
    answer?.wallet
      ? answer.wallet.spoolsLeft > 0
        ? `${answer.wallet.spoolsLeft} of 3 scored flights left`
        : 'no scored flights left today'
      : null,
  ]
    .filter((s): s is string => s !== null)
    .join(' · ');
  const seconds = Math.round(match.tick / TICKS_PER_SECOND);
  const secondsLeft = Math.floor((ROUND_TICKS - match.tick) / TICKS_PER_SECOND);
  const still = useReducedMotion();
  const score = useCountUp(match.score, 900, still);
  const [card, setCard] = useState<string | null>(null);
  /** The server's last word on sharing: whether it can be posted, and whether it was. */
  const [shared, setShared] = useState<ShareAnswer | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** The answer to the day's question the player picked for their card, if any. */
  const [pick, setPick] = useState<string | null>(null);
  /** Where the posted card is in the day's thread. */
  const postedLink = shared?.posted ? shared.link : undefined;
  const question = shared?.question;
  /** The card as it will read, with the picked answer, or as it was posted. */
  const shownCard =
    card === null ? null : shared?.posted ? card : answeredCard(pick, card);
  const shareRef = useRef<HTMLDivElement | null>(null);
  const shareOpen = card !== null;
  // On a short phone the opened card, its question and Post comment can sit below the fold.
  useEffect(() => {
    if (!shareOpen) return;
    shareRef.current?.scrollIntoView({
      block: 'nearest',
      behavior: still ? 'auto' : 'smooth',
    });
  }, [shareOpen, still]);
  const [boardTab, setBoardTab] = useState<'today' | 'week'>('today');
  const shownBest = answer?.best ?? best;
  const hasStandings = Boolean(
    answer && (answer.standings.length > 0 || answer.weeklyStandings.length > 0)
  );
  const activeBoard =
    boardTab === 'week'
      ? (answer?.weeklyStandings ?? [])
      : (answer?.standings ?? []);

  const ask = async (confirm: boolean) => {
    setBusy(true);
    try {
      const reply = await share(confirm, confirm ? pick : null);
      setCard(reply.text);
      setShared(reply);
      if (confirm && reply.posted) noteShare();
      setNote(shareNote(reply));
    } catch (error) {
      setNote(error instanceof Error ? error.message : 'Could not share.');
    } finally {
      setBusy(false);
    }
  };

  const copyCard = async () => {
    if (!shownCard) return;
    try {
      await navigator.clipboard.writeText(shownCard);
      setNote('Copied. Paste it under today’s post.');
    } catch {
      setNote('Select the card and copy it.');
    }
  };

  return (
    <div className="overlay overlay--over">
      {reason === 'cleared' && !still && <Confetti />}
      <section className="result" data-reason={reason}>
        <h1 className="result__title">{title}</h1>
        {killer ? (
          <p className="result__sub result__by">
            <KiteThumb look={skyLook(killer, match.sky)} size={30} />
            <span>
              Cut by <strong>{killer.name}</strong>
            </span>
          </p>
        ) : (
          <p className="result__sub">{sub}</p>
        )}
        <p className="result__score" aria-label={String(match.score)}>
          {score}
        </p>
        <p className="result__place">
          <strong>{place}</strong>
          {standing && (
            <span>{standing.charAt(0).toUpperCase() + standing.slice(1)}</span>
          )}
        </p>

        <div className="result__gains">
          <KampungLine answer={answer} guest={guest} />
          <Earned answer={answer} guest={guest} />
          {answer && answer.captured.length > 0 && (
            <p className="result__captured">
              Added to bag: {answer.captured.map((c) => c.name).join(', ')}
            </p>
          )}
        </div>

        <div className="result__actions">
          <button type="button" className="btn btn--primary" onClick={onAgain}>
            Fly again
          </button>
          {!guest && !card && (
            <button
              type="button"
              className="btn"
              disabled={answer == null || busy}
              onClick={() => void ask(false)}
            >
              Share
            </button>
          )}
        </div>

        {!guest && card && (
          <div className="share" ref={shareRef}>
            {question && !shared?.posted && (
              <AnswerPick
                question={question}
                pick={pick}
                disabled={busy}
                onPick={setPick}
              />
            )}
            {question && shared?.posted && shared.poll && (
              <Answers
                question={question}
                poll={shared.poll}
                mine={shared.answer}
              />
            )}
            <pre className="share__card">{shownCard}</pre>
            {note && <p className="share__note">{note}</p>}
            <div className="share__actions">
              {shared?.canPost && !shared.posted && (
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={busy}
                  onClick={() => void ask(true)}
                >
                  Post comment
                </button>
              )}
              {postedLink && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => navigateTo(postedLink)}
                >
                  See it in the thread
                </button>
              )}
              <button
                type="button"
                className="btn"
                onClick={() => void copyCard()}
              >
                Copy
              </button>
            </div>
          </div>
        )}
        {!guest && !card && note && <p className="share__note">{note}</p>}

        <details className="result__more">
          <summary>
            {hasStandings ? 'Flight details and standings' : 'Flight details'}
          </summary>

          <div className="details-section">
            <div className="details-section__head">
              <p className="result__more-label">This flight</p>
              <span className="details-section__total">{match.score} pts</span>
            </div>
            <ul className="lines">
              {cut.map((e) => {
                const k = e.type === 'cut' ? match.kites[e.victim] : null;
                if (!k || e.type !== 'cut') return null;
                return (
                  <li key={`${k.id}-${e.tick}`}>
                    <span className="lines__kite">
                      <KiteThumb look={skyLook(k, match.sky)} size={20} />
                      <span>Cut {k.name}</span>
                    </span>
                    <span>+{e.points}</span>
                  </li>
                );
              })}
              {reason === 'time' && (
                <li>
                  <span>Lasted {seconds} s</span>
                  <span>+{POINTS.survive}</span>
                </li>
              )}
              {reason === 'cleared' && end?.type === 'end' && (
                <li>
                  <span>Cleared with {secondsLeft} s left</span>
                  <span>+{end.points}</span>
                </li>
              )}
              {(reason === 'cut' || reason === 'crashed') && (
                <li>
                  <span>Lasted {seconds} s</span>
                  <span>+0</span>
                </li>
              )}
            </ul>
            {answer && answer.counted && answer.coins.lines.length > 0 && (
              <div className="coin-chips" aria-label="Coins earned">
                <span className="coin-chips__head">
                  <Coin size={13} />
                  Coins
                </span>
                {answer.coins.lines.map((l) => (
                  <span key={l.label} className="coin-chip">
                    {l.label} +{l.coins}
                  </span>
                ))}
              </div>
            )}
          </div>

          {hasStandings ? (
            <div className="details-section details-section--board">
              <div className="details-section__head">
                <p className="result__more-label">Standings</p>
                <div
                  className="board-tabs"
                  role="tablist"
                  aria-label="Standings period"
                >
                  <button
                    type="button"
                    role="tab"
                    className="board-tabs__btn"
                    aria-selected={boardTab === 'today'}
                    onClick={() => setBoardTab('today')}
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    role="tab"
                    className="board-tabs__btn"
                    aria-selected={boardTab === 'week'}
                    onClick={() => setBoardTab('week')}
                  >
                    This week
                  </button>
                </div>
              </div>
              <p className="details-section__sub">
                {boardTab === 'today'
                  ? `Day ${day} · Best single flight (your best: ${shownBest})`
                  : 'Mon–Sun · Sum of daily best flights'}
              </p>
              {activeBoard.length === 0 ? (
                <p className="details-section__empty">No scored flights yet.</p>
              ) : (
                <ol
                  className="standings"
                  aria-label={
                    boardTab === 'today'
                      ? "Today's best flights"
                      : "This week's top flyers"
                  }
                >
                  {activeBoard.map((row) => {
                    const isMe = me !== null && row.name === me;
                    return (
                      <li key={row.rank} data-mine={isMe || undefined}>
                        <span className="standings__rank">#{row.rank}</span>
                        <span className="standings__name">
                          {row.name}
                          {isMe && <span className="standings__you">you</span>}
                        </span>
                        <span className="standings__score">{row.score}</span>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          ) : (
            <p className="result__best">Your best today: {shownBest}</p>
          )}
        </details>

        {!guest &&
          subscription.view.canSubscribe &&
          (!subscription.view.subscribed || subscription.joinedNow) && (
            <div className="subscribe-offer">
              {subscription.joinedNow && ACTS_AS_PLAYER ? (
                <p className="subscribe-offer__done">
                  Joined r/{subscription.view.subreddit} · Tomorrow’s sky will
                  land in your feed.
                </p>
              ) : subscription.joinedNow ? (
                // Reddit gives no way to check a subscription, so before approval the game
                // says what it did and offers the subreddit's own Join button.
                <>
                  <p className="subscribe-offer__copy">
                    Asked Reddit to add you to r/{subscription.view.subreddit}.
                    Until Reddit approves this game, that may not go through.
                  </p>
                  <button
                    type="button"
                    className="btn"
                    onClick={() =>
                      navigateTo(
                        `https://www.reddit.com/r/${subscription.view.subreddit}/`
                      )
                    }
                  >
                    Open r/{subscription.view.subreddit}
                  </button>
                </>
              ) : (
                <>
                  <p className="subscribe-offer__copy">
                    New sky every day at 00:00 UTC.
                  </p>
                  <button
                    type="button"
                    className="btn"
                    disabled={subscription.busy}
                    onClick={() => void subscription.join()}
                  >
                    {subscription.busy
                      ? 'Joining…'
                      : `Join r/${subscription.view.subreddit}`}
                  </button>
                  {subscription.error && (
                    <p className="subscribe-offer__err">{subscription.error}</p>
                  )}
                </>
              )}
            </div>
          )}

        <Report day={day} />
      </section>
    </div>
  );
}

mount(<Game />);
