import { describe, it, expect, vi, beforeEach } from 'vitest';

const { tracks, appMode, bestAvailableDeck } = vi.hoisted(() => {
  const tracks: { path: string | null; status: string }[] = [];
  return {
    tracks,
    appMode: { mode: 'performance' },
    bestAvailableDeck: vi.fn((inEditMode: boolean): string | null => (inEditMode ? 'E' : 'A'))
  };
});

vi.mock('@renderer/stores/collection', () => ({
  useCollectionStore: () => ({ tracks })
}));

vi.mock('@renderer/stores/decks', () => ({
  useDecksStore: () => ({ bestAvailableDeck })
}));

vi.mock('@renderer/stores/appMode', () => ({
  useAppModeStore: () => appMode
}));

vi.mock('@renderer/utils/deckDrop', () => ({
  loadToDeck: vi.fn()
}));

import { useLoadToBestDeck } from '../useLoadToBestDeck';
import { loadToDeck } from '@renderer/utils/deckDrop';

const mockedLoadToDeck = vi.mocked(loadToDeck);

describe('useLoadToBestDeck', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tracks.splice(0, tracks.length);
    appMode.mode = 'performance';
  });

  it('loads a ready track onto the deck the decks store picks', () => {
    tracks.push({ path: '/a.mp3', status: 'ready' });

    useLoadToBestDeck()('/a.mp3');

    expect(mockedLoadToDeck).toHaveBeenCalledWith('/a.mp3', 'A');
  });

  it('asks for the edit deck in edit mode', () => {
    tracks.push({ path: '/a.mp3', status: 'ready' });
    appMode.mode = 'edit';

    useLoadToBestDeck()('/a.mp3');

    expect(bestAvailableDeck).toHaveBeenCalledWith(true);
    expect(mockedLoadToDeck).toHaveBeenCalledWith('/a.mp3', 'E');
  });

  it('leaves a track that is not analyzed yet alone', () => {
    tracks.push({ path: '/a.mp3', status: 'analyzing' });

    useLoadToBestDeck()('/a.mp3');

    expect(mockedLoadToDeck).not.toHaveBeenCalled();
  });

  it('leaves a path the collection does not hold alone', () => {
    useLoadToBestDeck()('/missing.mp3');

    expect(mockedLoadToDeck).not.toHaveBeenCalled();
  });

  it('does nothing when no deck is free', () => {
    tracks.push({ path: '/a.mp3', status: 'ready' });
    bestAvailableDeck.mockReturnValueOnce(null);

    useLoadToBestDeck()('/a.mp3');

    expect(mockedLoadToDeck).not.toHaveBeenCalled();
  });
});
