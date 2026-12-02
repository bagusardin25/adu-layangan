// The player's bag of captured kites: fetched from the server and updated live after every
// counted flight that cuts a rival.

import { useCallback, useEffect, useState } from 'react';
import { MAX_CAPTURED } from '../../shared/collection.ts';
import type { CapturedKite } from '../../shared/collection.ts';

export type CollectionView = {
  guest: boolean;
  items: CapturedKite[];
};

export function useCollection(): {
  items: CapturedKite[];
  guest: boolean;
  addCaptured: (added: CapturedKite[]) => void;
} {
  const [view, setView] = useState<CollectionView>({ guest: true, items: [] });

  useEffect(() => {
    let current = true;
    fetch('/api/collection')
      .then((res) =>
        res.ok ? (res.json() as Promise<CollectionView>) : null
      )
      .then((data) => {
        if (current && data) setView(data);
      })
      .catch(() => {
        // Offline: bag stays empty until the server answers again.
      });
    return () => {
      current = false;
    };
  }, []);

  const addCaptured = useCallback((added: CapturedKite[]) => {
    if (added.length === 0) return;
    setView((prev) => {
      const seen = new Set(prev.items.map((c) => c.id));
      const fresh = added.filter((c) => !seen.has(c.id));
      if (fresh.length === 0) return prev;
      return {
        guest: false,
        items: [...fresh, ...prev.items].slice(0, MAX_CAPTURED),
      };
    });
  }, []);

  return { items: view.items, guest: view.guest, addCaptured };
}
