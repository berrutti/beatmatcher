<template>
  <div ref="bodyEl" class="collection__body collection__body--playlist">
    <div
      :ref="setPlaylistListEl"
      class="collection__list"
      :class="{
        'collection__list--drop-target': insertIdx !== null && playlistItems.length === 0
      }"
      :style="showAddSection ? { flex: `${1 - addShare} 1 0` } : undefined"
      @pointermove="onListPointerMove"
      @pointerleave="insertIdx = null"
    >
      <div v-if="playlistItems.length === 0" class="collection__empty" style="height: 60px">
        {{ $t('browser.emptyPlaylist') }}
      </div>
      <Table
        :class="{ 'collection__table--reordering': playlistDragFromIdx !== null }"
        v-else
        :on-header-contextmenu="onHeaderContextmenu"
      >
        <template #colgroup>
          <col :style="{ width: PLAYLIST_CHROME_WIDTH.playlistGrip + 'px' }" />
          <col :style="{ width: PLAYLIST_CHROME_WIDTH.playlistIdx + 'px' }" />
          <TableColgroup :fields="store.orderedVisibleColumns" :get-width="columnWidth" />
          <col :style="{ width: actionsColumnWidth + 'px' }" />
          <col :style="{ width: PLAYLIST_CHROME_WIDTH.remove + 'px' }" />
        </template>
        <template #header>
          <TableHeaderCell></TableHeaderCell>
          <TableHeaderCell></TableHeaderCell>
          <TableHeaderCells
            :fields="store.orderedVisibleColumns"
            :get-label="getColumnLabel"
            :dragging-column="draggingColumn"
            :drop-target-column="dropTargetColumn"
            :is-resizable="isResizableField"
            :on-column-header-pointer-down="onColumnHeaderPointerDown"
            :on-resizer-pointer-down="onResizerPointerDown"
            :on-auto-fit-column="autoFitColumn"
          />
          <TableHeaderCell align="right">{{ $t('browser.colDecks') }}</TableHeaderCell>
          <TableHeaderCell></TableHeaderCell>
        </template>
        <tr
          v-for="(item, index) in playlistItems"
          :key="item.path"
          class="collection__row collection__playlist-track"
          :class="{
            'collection__playlist-track--dragging': playlistDragFromIdx === index,
            'collection__item--played': mixerStore.playedPaths.has(item.path),
            'collection__item--cursor': isCursor(item.path),
            'collection__playlist-track--insert-before': insertIdx === index,
            'collection__playlist-track--insert-after':
              insertIdx === playlistItems.length && index === playlistItems.length - 1
          }"
          :data-row-key="item.path"
          :style="rowShiftStyle(index)"
          @pointerdown="onPlaylistTrackPointerDown($event, index)"
          @dblclick="loadToBestDeck(item.path)"
          @contextmenu.prevent="item.entry && contextMenuEl?.open($event, item.entry.id)"
        >
          <td
            class="collection__td collection__playlist-handle"
            @pointerdown.stop="onGripPointerDown($event, index)"
          >
            <span class="collection__playlist-grip">⠿</span>
          </td>
          <td
            class="collection__td collection__playlist-handle"
            @pointerdown.stop="onGripPointerDown($event, index)"
          >
            <span class="collection__playlist-num">{{ index + 1 }}</span>
          </td>
          <td
            v-for="field in store.orderedVisibleColumns"
            :key="field"
            class="collection__td"
            :class="columnCellClass(field)"
          >
            <template v-if="isMetadataField(field)">
              <span
                class="collection__meta-value"
                :class="{ 'collection__meta-value--title': field === 'title' }"
                v-tooltip="field === 'title' ? item.label : (item.entry?.[field] ?? '-')"
                >{{ field === 'title' ? item.label : (item.entry?.[field] ?? '-') }}</span
              >
            </template>
            <template v-else-if="field === 'bpm'">
              <TrackBpmCell
                :status="item.entry?.status ?? null"
                :bpm="item.bpm"
                :on-analyze="() => item.entry && store.analyzeTrack(item.entry.id)"
                :on-set-bpm="() => item.entry && openBpmModal(item.entry.id)"
              />
            </template>
            <template v-else>
              {{ formatAddedDate(item.addedAt) }}
            </template>
          </td>
          <td class="collection__td collection__td--actions">
            <div class="collection__item-actions">
              <Buttons
                :path="item.path"
                :disabled="item.entry === null || item.entry.status !== 'ready'"
              />
            </div>
          </td>
          <td class="collection__td collection__td--remove">
            <button
              class="collection__item-remove"
              tabindex="-1"
              @click.stop="removeFromActivePlaylist(item.path)"
            >
              ✕
            </button>
          </td>
          <td class="collection__td"></td>
        </tr>
      </Table>
    </div>

    <div
      class="collection__add-section"
      :class="{ 'collection__add-section--open': showAddSection }"
      :style="showAddSection ? { flex: `${addShare} 1 0` } : undefined"
    >
      <div
        v-if="showAddSection"
        class="collection__add-resize"
        @pointerdown="onResizePointerDown"
      />
      <div class="collection__add-bar">
        <button
          class="collection__add-toggle"
          tabindex="-1"
          @click="showAddSection = !showAddSection"
        >
          <span class="collection__add-chevron">{{ showAddSection ? '▾' : '▸' }}</span>
          {{ $t('browser.addTracks') }}
        </button>
        <Search v-if="showAddSection" v-model="addSectionSearch" />
      </div>
      <AllTracksView
        v-if="showAddSection"
        class="collection__add-body"
        :tracks="addableTracks"
        :empty-message="addableEmptyMessage"
        :drop-outside-decks="dropOnPlaylist"
      >
        <template #row-action="{ track }">
          <button tabindex="-1" class="collection__item-btn" @click.stop="addToPlaylist(track)">
            +
          </button>
        </template>
      </AllTracksView>
    </div>

    <BpmModal
      :open="bpmModalTrackId !== null"
      :current-bpm="bpmModalCurrentBpm"
      @submit="onBpmSubmit"
      @cancel="bpmModalTrackId = null"
    />
    <TrackContextMenu ref="contextMenuEl" @set-bpm="openBpmModal" />
    <ColumnVisibilityMenu ref="columnMenuEl" />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onUnmounted } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  useCollectionStore,
  isMetadataField,
  type CollectionEntry
} from '@renderer/stores/collection';
import { useMixerStore } from '@renderer/stores/mixer';
import { useElementSize } from '@renderer/composables/useElementSize';
import {
  useColumnResize,
  usePinnedColumnsWidth,
  columnCellClass,
  TABLE_CHROME_WIDTH
} from '@renderer/composables/useColumnResize';
import { startTrackDrag } from '@renderer/composables/useTrackDrag';
import { reorderShift } from '@renderer/utils/reorderShift';
import { insertIndexAt, targetIndexAt } from '@renderer/utils/dropIndex';
import { matchesTrackQuery } from '@renderer/utils/trackSearch';
import { useBpmModal } from '@renderer/composables/useBpmModal';
import { useRowCursor } from '@renderer/composables/useRowCursor';
import { playlistListId, useBrowseStore } from '@renderer/stores/browse';
import { lowerPaneShare } from '@renderer/utils/splitShare';
import { TRACK_ROW_HEIGHT } from '@renderer/utils/rowWindow';
import { useLoadToBestDeck } from '@renderer/composables/useLoadToBestDeck';
import { useColumnVisibilityMenuTrigger } from '@renderer/composables/useColumnVisibilityMenuTrigger';
import { displayName, formatAddedDate } from '@renderer/utils/trackDisplay';
import { useDeckButtons } from '@renderer/composables/useDeckButtons';
import BpmModal from '@renderer/components/modals/BpmModal.vue';
import Search from '@renderer/components/collection/Search.vue';
import AllTracksView from '@renderer/components/collection/AllTracksView.vue';
import Buttons from '@renderer/components/collection/Buttons.vue';
import Table from '@renderer/components/collection/Table.vue';
import TableColgroup from '@renderer/components/collection/TableColgroup.vue';
import TableHeaderCell from '@renderer/components/collection/TableHeaderCell.vue';
import TableHeaderCells from '@renderer/components/collection/TableHeaderCells.vue';
import TrackBpmCell from '@renderer/components/collection/TrackBpmCell.vue';
import TrackContextMenu from '@renderer/components/collection/TrackContextMenu.vue';
import ColumnVisibilityMenu from '@renderer/components/collection/ColumnVisibilityMenu.vue';

const props = defineProps<{ playlistId: string }>();

const { t } = useI18n();

const store = useCollectionStore();
const loadToBestDeck = useLoadToBestDeck();
const mixerStore = useMixerStore();

const contextMenuEl = ref<InstanceType<typeof TrackContextMenu> | null>(null);
const { columnMenuEl, onHeaderContextmenu } = useColumnVisibilityMenuTrigger();

const PLAYLIST_CHROME_WIDTH = { ...TABLE_CHROME_WIDTH, playlistIdx: 28, playlistGrip: 20 };
const { columnWidth: actionsColumnWidth } = useDeckButtons();

const playlistDetailFixedTotal = computed(
  () =>
    PLAYLIST_CHROME_WIDTH.playlistIdx +
    PLAYLIST_CHROME_WIDTH.playlistGrip +
    actionsColumnWidth.value +
    PLAYLIST_CHROME_WIDTH.remove
);

const playlistDetail = useElementSize();
const playlistListEl = playlistDetail.el;
const playlistDetailViewportWidth = playlistDetail.width;
const setPlaylistListEl = playlistDetail.setEl;

const pinnedColumnsWidth = usePinnedColumnsWidth();
const playlistDetailAvailableResizableWidth = () =>
  Math.max(
    0,
    playlistDetailViewportWidth.value - playlistDetailFixedTotal.value - pinnedColumnsWidth.value
  );

const {
  columnWidth,
  getColumnLabel,
  draggingColumn,
  dropTargetColumn,
  isResizableField,
  onColumnHeaderPointerDown,
  onResizerPointerDown,
  autoFitColumn
} = useColumnResize(playlistDetailAvailableResizableWidth);

const activePlaylist = computed(
  () => store.playlists.find((p) => p.id === props.playlistId) ?? null
);

type PlaylistItem = {
  path: string;
  entry: CollectionEntry | null;
  label: string;
  bpm: number | null;
  addedAt: number | null;
};

const playlistItems = computed((): PlaylistItem[] => {
  const playlist = activePlaylist.value;
  if (!playlist) return [];
  return playlist.paths.map((path) => {
    const entry = store.tracks.find((track) => track.path === path) ?? null;
    const label = entry
      ? (entry.title ?? displayName(entry.name))
      : (path.split('/').pop() ?? path);
    const bpm = entry ? store.getBpm(entry) : null;
    return { path, entry, label, bpm, addedAt: playlist.addedAt[path] ?? null };
  });
});

const { cursorKey, isCursor } = useRowCursor(
  () => playlistListId(props.playlistId),
  () => playlistItems.value.map((item) => item.path)
);

watch(cursorKey, async (key) => {
  if (key === null) return;
  await nextTick();
  const row = playlistListEl.value?.querySelector(`[data-row-key="${CSS.escape(key)}"]`);
  row?.scrollIntoView({ block: 'nearest' });
});

const showAddSection = ref(false);
const addSectionSearch = ref('');

const addableTracks = computed(() => {
  const playlist = activePlaylist.value;
  if (!playlist) return [];
  return store.tracks.filter((track) => {
    if (!track.path || track.status !== 'ready') return false;
    if (playlist.paths.includes(track.path)) return false;
    return matchesTrackQuery(track, displayName(track.name), addSectionSearch.value);
  });
});

const addableEmptyMessage = computed(() => {
  if (!store.tracks.some((track) => track.status === 'ready')) return t('browser.noAnalyzed');
  return addSectionSearch.value.trim() ? t('browser.noResults') : t('browser.allInPlaylist');
});

function addToPlaylist(track: CollectionEntry) {
  if (track.path) store.addToPlaylist(props.playlistId, track.path);
}

const browse = useBrowseStore();
const bodyEl = ref<HTMLElement | null>(null);
const draggedShare = ref<number | null>(null);
const addShare = computed(() => draggedShare.value ?? browse.addTracksShare);

const MIN_PLAYLIST_PX = 2 * TRACK_ROW_HEIGHT;
const MIN_ADD_SECTION_PX = 3 * TRACK_ROW_HEIGHT;

let stopResize: (() => void) | null = null;

function onResizePointerDown(event: PointerEvent) {
  const body = bodyEl.value;
  if (event.button !== 0 || !body) return;
  event.preventDefault();
  const rect = body.getBoundingClientRect();
  document.body.style.cursor = 'row-resize';

  function onMove(move: PointerEvent) {
    draggedShare.value = lowerPaneShare(
      move.clientY,
      rect.top,
      rect.height,
      MIN_PLAYLIST_PX,
      MIN_ADD_SECTION_PX
    );
  }

  function stop() {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', stop);
    window.removeEventListener('pointercancel', stop);
    document.body.style.cursor = '';
    if (draggedShare.value !== null) browse.setAddTracksShare(draggedShare.value);
    draggedShare.value = null;
    stopResize = null;
  }

  stopResize = stop;
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', stop);
  window.addEventListener('pointercancel', stop);
}

onUnmounted(() => stopResize?.());

const insertIdx = ref<number | null>(null);

watch(
  () => store.draggingPath,
  (path) => {
    if (path === null) insertIdx.value = null;
  }
);

function playlistRows(): HTMLElement[] {
  return Array.from(
    playlistListEl.value?.querySelectorAll<HTMLElement>('.collection__playlist-track') ?? []
  );
}

function playlistInsertIndex(clientY: number, rows = playlistRows()): number {
  const firstRow = rows[0];
  if (!firstRow) return 0;
  const rect = firstRow.getBoundingClientRect();
  return insertIndexAt(clientY, rect.top, rect.height, rows.length);
}

function onListPointerMove(event: PointerEvent) {
  const path = store.draggingPath;
  if (path === null || !activePlaylist.value || activePlaylist.value.paths.includes(path)) return;
  insertIdx.value = playlistInsertIndex(event.clientY);
}

function dropOnPlaylist(path: string, clientX: number, clientY: number): HTMLElement | null {
  const listEl = playlistListEl.value;
  const under = document.elementFromPoint(clientX, clientY);
  if (!listEl || !under || !listEl.contains(under)) return null;
  const rows = playlistRows();
  const index = playlistInsertIndex(clientY, rows);
  const landing = rows[index] ?? rows.at(-1) ?? listEl;
  store.addToPlaylist(props.playlistId, path, index);
  return landing;
}

function removeFromActivePlaylist(path: string) {
  store.removeFromPlaylist(props.playlistId, path);
}

const playlistDragFromIdx = ref<number | null>(null);
const playlistDropIdx = ref<number | null>(null);
const playlistRowHeight = ref(0);

function rowShiftStyle(index: number) {
  const from = playlistDragFromIdx.value;
  const drop = playlistDropIdx.value;
  if (from === null || drop === null) return undefined;
  const shift = reorderShift(index, from, drop);
  return shift === 0
    ? undefined
    : { transform: `translateY(${shift * playlistRowHeight.value}px)` };
}

function onPlaylistTrackPointerDown(event: PointerEvent, fromIdx: number) {
  const item = playlistItems.value[fromIdx];
  if (item?.entry?.status !== 'ready') return;
  startTrackDrag(store, event, item.path);
}

function onGripPointerDown(event: PointerEvent, fromIdx: number) {
  if (event.button !== 0) return;
  const playlist = activePlaylist.value;
  if (!playlist) return;
  // A reorder needs WebKit's own autoscroll, or a track cannot be dropped above
  // the visible area. The drag-to-deck path suppresses it instead.
  playlistDragFromIdx.value = fromIdx;
  playlistDropIdx.value = fromIdx;

  const listEl = playlistListEl.value;
  const rows = listEl?.querySelectorAll<HTMLElement>('.collection__playlist-track');
  const firstRow = rows?.[0];
  const rowHeight = firstRow ? firstRow.getBoundingClientRect().height : 0;
  const rowCount = rows ? rows.length : 0;
  const contentTop = firstRow ? firstRow.offsetTop : 0;
  playlistRowHeight.value = rowHeight;
  const grabOffsetY = firstRow
    ? event.clientY - firstRow.getBoundingClientRect().top - fromIdx * rowHeight
    : 0;

  function computeTargetIdx(clientY: number): number {
    if (!listEl || !rows) return fromIdx;
    const listRect = listEl.getBoundingClientRect();
    const withinContent = clientY - listRect.top + listEl.scrollTop;
    return targetIndexAt(withinContent, grabOffsetY, contentTop, rowHeight, rowCount);
  }

  function keepSlotVisible(targetIdx: number) {
    if (!listEl) return;
    const slot = contentTop + targetIdx * rowHeight;
    const top = listEl.scrollTop;
    const bottom = top + listEl.clientHeight - rowHeight;
    if (slot < top) listEl.scrollTop = slot;
    else if (slot > bottom) listEl.scrollTop = slot - listEl.clientHeight + rowHeight;
  }

  function onMove(event: PointerEvent) {
    const targetIdx = computeTargetIdx(event.clientY);
    playlistDropIdx.value = targetIdx;
    keepSlotVisible(targetIdx);
  }

  function resetDrag() {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    playlistDragFromIdx.value = null;
    playlistDropIdx.value = null;
  }

  function onUp(event: PointerEvent) {
    const from = playlistDragFromIdx.value;
    const targetIdx = computeTargetIdx(event.clientY);
    resetDrag();
    if (from === null || targetIdx === from) return;
    store.moveInPlaylist(playlist?.id ?? null, from, targetIdx);
  }

  function onCancel() {
    resetDrag();
  }

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
}

const { bpmModalTrackId, bpmModalCurrentBpm, openBpmModal, onBpmSubmit } = useBpmModal();
</script>
