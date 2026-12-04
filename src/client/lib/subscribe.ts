// Subscribing to the subreddit from inside the game. Only ever happens on an explicit player tap.

import { useCallback, useEffect, useState } from 'react';
import { noteSubscribe } from './journey.ts';

export type SubscribeView = {
  guest: boolean;
  subreddit: string;
  subscribed: boolean;
  canSubscribe: boolean;
};

const EMPTY: SubscribeView = {
  guest: true,
  subreddit: 'AduLayangan',
  subscribed: false,
  canSubscribe: false,
};

export type SubscribeState = {
  view: SubscribeView;
  /** True when the player subscribed during this visit, so we can confirm it once. */
  joinedNow: boolean;
  busy: boolean;
  error: string | null;
  join: () => Promise<void>;
};

export function useSubscribe(): SubscribeState {
  const [view, setView] = useState<SubscribeView>(EMPTY);
  const [joinedNow, setJoinedNow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    fetch('/api/subscribe')
      .then((res) => (res.ok ? (res.json() as Promise<SubscribeView>) : null))
      .then((v) => {
        if (current && v) setView(v);
      })
      .catch(() => {
        // Offline: leave the invite hidden until the server answers.
      });
    return () => {
      current = false;
    };
  }, []);

  const join = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/subscribe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      const data = (await res.json()) as SubscribeView & { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Could not join right now.');
      setView(data);
      setJoinedNow(true);
      noteSubscribe();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not join right now.'
      );
    } finally {
      setBusy(false);
    }
  }, []);

  return { view, joinedNow, busy, error, join };
}
