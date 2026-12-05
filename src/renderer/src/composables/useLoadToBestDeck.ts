import { useCollectionStore } from '@renderer/stores/collection';
import { useDecksStore } from '@renderer/stores/decks';
import { useAppModeStore } from '@renderer/stores/appMode';
import { loadToDeck } from '@renderer/utils/deckDrop';

export function useLoadToBestDeck() {
  const collection = useCollectionStore();
  const decks = useDecksStore();
  const appMode = useAppModeStore();

  return (path: string) => {
    const entry = collection.tracks.find((track) => track.path === path);
    if (!entry || entry.status !== 'ready') return;
    const target = decks.bestAvailableDeck(appMode.mode === 'edit');
    if (!target) return;
    loadToDeck(path, target);
  };
}
