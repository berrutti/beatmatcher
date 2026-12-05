<template>
  <div class="mixer" :style="{ '--mixer-knob-size': `${KNOB_SIZE}px` }">
    <div class="mixer__channels">
      <div class="mixer__master">
        <span class="mixer__channel-label" aria-hidden="true">&nbsp;</span>
        <div class="mixer__knobs">
          <div v-if="mixer.sendSpec" class="mixer__knob-row mixer__knob-row--send">
            <div v-if="mixer.tailSpec" class="mixer__master-knob">
              <Knob
                :spec="mixer.tailSpec"
                :value="mixer.masterEffectValue(mixer.tailSpec)"
                :size="KNOB_SIZE"
                :click-resets="settings.sliderClickResets"
                :tooltip="
                  $t('mixer.tailHint', {
                    gesture: $t(
                      settings.sliderClickResets ? 'resetGesture.click' : 'resetGesture.doubleClick'
                    )
                  })
                "
                @input="(value) => mixer.setMasterEffect(mixer.tailSpec, value)"
                @reset="mixer.setMasterEffect(mixer.tailSpec, mixer.tailSpec.defaultValue)"
              />
              <span class="mixer__knob-label mixer__master-label">
                {{ $t('mixer.tail') }}
                <span>{{
                  $t('mixer.tailRange', {
                    min: formatSeconds(mixer.tailSpec.min),
                    max: formatSeconds(mixer.tailSpec.max)
                  })
                }}</span>
              </span>
            </div>
            <span v-else class="mixer__knob-spacer" />
          </div>
          <div v-for="spec in eqBands" :key="spec.param" class="mixer__knob-row">
            <span class="mixer__knob-spacer" />
          </div>
          <div v-if="mixer.resonanceSpec" class="mixer__knob-row mixer__knob-row--filter">
            <div class="mixer__master-knob">
              <Knob
                :spec="mixer.resonanceSpec"
                :value="mixer.masterEffectValue(mixer.resonanceSpec)"
                :size="KNOB_SIZE"
                :click-resets="settings.sliderClickResets"
                :tooltip="
                  $t('mixer.resonanceHint', {
                    gesture: $t(
                      settings.sliderClickResets ? 'resetGesture.click' : 'resetGesture.doubleClick'
                    )
                  })
                "
                @input="(value) => mixer.setMasterEffect(mixer.resonanceSpec, value)"
                @reset="
                  mixer.setMasterEffect(mixer.resonanceSpec, mixer.resonanceSpec.defaultValue)
                "
              />
              <span class="mixer__knob-label mixer__master-label">{{ $t('mixer.resonance') }}</span>
            </div>
          </div>
        </div>
      </div>

      <div
        v-for="deckId in DECKS_DISPOSITION"
        :key="deckId"
        class="mixer__channel"
        :class="[
          swarmChannelClass(deckId),
          { 'mixer__channel--inactive': !mixer.activeDecks.includes(deckId) }
        ]"
      >
        <span class="mixer__channel-label" :style="{ color: decks.decks[deckId].accent }">{{
          deckId
        }}</span>

        <div class="mixer__knobs">
          <div v-if="mixer.sendSpec" class="mixer__knob-row mixer__knob-row--send">
            <span class="mixer__knob-label mixer__knob-side">{{ $t('mixer.reverb') }}</span>
            <ChannelKnob
              :deck-id="deckId"
              :spec="mixer.sendSpec"
              :size="KNOB_SIZE"
              :tooltip="
                $t('mixer.sendHint', {
                  gesture: $t(
                    settings.sliderClickResets ? 'resetGesture.click' : 'resetGesture.doubleClick'
                  )
                })
              "
            />
          </div>
          <div v-for="spec in eqBands" :key="spec.param" class="mixer__knob-row">
            <span class="mixer__knob-label mixer__knob-side">{{ bandLabel(spec.param) }}</span>
            <ChannelKnob
              :deck-id="deckId"
              :spec="spec"
              :size="KNOB_SIZE"
              :tooltip="
                $t('mixer.eqHint', {
                  gesture: $t(
                    settings.sliderClickResets ? 'resetGesture.click' : 'resetGesture.doubleClick'
                  )
                })
              "
            />
          </div>
          <div v-if="mixer.filterSpec" class="mixer__knob-row mixer__knob-row--filter">
            <button
              class="mixer__fx-btn mixer__knob-side"
              :class="{ 'mixer__fx-btn--active': mixer.paramActive(deckId, FILTER_ACTIVE) }"
              :style="{ '--fader-accent': decks.decks[deckId].accent }"
              tabindex="-1"
              v-tooltip="$t('mixer.filterToggle')"
              @click="mixer.swarmToggleParam(deckId, FILTER_ACTIVE)"
            >
              F
            </button>
            <ChannelKnob
              :deck-id="deckId"
              :spec="mixer.filterSpec"
              :size="KNOB_SIZE"
              :tooltip="
                $t('mixer.filterHint', {
                  gesture: $t(
                    settings.sliderClickResets ? 'resetGesture.click' : 'resetGesture.doubleClick'
                  )
                })
              "
            />
          </div>
        </div>

        <div class="mixer__fader-row">
          <input
            type="range"
            class="mixer__fader"
            :min="mixer.faderSpec.min"
            :max="mixer.faderSpec.max"
            :step="mixer.faderSpec.step"
            :value="mixer.paramValue(deckId, FADER_GAIN)"
            orient="vertical"
            :style="{ '--fader-accent': decks.decks[deckId].accent }"
            v-tooltip="
              $t('mixer.faderHint', {
                gesture: $t(
                  settings.sliderClickResets ? 'resetGesture.click' : 'resetGesture.doubleClick'
                )
              })
            "
            v-slider-reset="{
              enabled: settings.sliderClickResets,
              reset: () => onReset(deckId, mixer.faderSpec)
            }"
            @input="(e) => onInput(deckId, mixer.faderSpec, e)"
            @dblclick="onReset(deckId, mixer.faderSpec)"
          />
          <div class="mixer__meter">
            <div
              class="mixer__meter-mask"
              :style="{ height: `${(1 - deckParams[deckId]) * 100}%` }"
            />
            <div
              v-if="deckPeaks[deckId].value > 0"
              class="mixer__meter-peak"
              :style="{ bottom: `${deckPeaks[deckId].value * 100}%` }"
            />
          </div>
        </div>

        <div class="mixer__assign" v-tooltip="$t('mixer.assignHint')">
          <button
            v-for="option in XFADER_ASSIGNS"
            :key="option.value"
            class="mixer__assign-btn"
            :class="{ 'mixer__assign-btn--active': mixer.xfaderAssign[deckId] === option.value }"
            :style="{ '--fader-accent': decks.decks[deckId].accent }"
            :aria-label="$t(option.label)"
            tabindex="-1"
            @click="mixer.toggleXfaderAssign(deckId, option.value)"
          >
            {{ option.short }}
          </button>
        </div>

        <button
          class="mixer__cue-btn"
          :class="{ 'mixer__cue-btn--active': mixer.cueActive[deckId] }"
          v-tooltip="$t('mixer.cueHint')"
          tabindex="-1"
          @click="mixer.swarmSetCue(deckId, !mixer.cueActive[deckId])"
        >
          {{ $t('mixer.cue') }}
        </button>
      </div>
    </div>

    <div class="mixer__xfader">
      <span class="mixer__xfader-end">{{ $t('mixer.assignA') }}</span>
      <input
        type="range"
        class="mixer__xfader-slider"
        min="-1"
        max="1"
        step="0.01"
        :value="mixer.xfaderPosition"
        v-tooltip="
          $t('mixer.xfaderHint', {
            gesture: $t(
              settings.sliderClickResets ? 'resetGesture.click' : 'resetGesture.doubleClick'
            )
          })
        "
        v-slider-reset="{
          enabled: settings.sliderClickResets,
          reset: () => mixer.setXfaderPosition(0)
        }"
        @input="(e) => mixer.setXfaderPosition(parseFloat((e.target as HTMLInputElement).value))"
        @dblclick="mixer.setXfaderPosition(0)"
      />
      <span class="mixer__xfader-end">{{ $t('mixer.assignB') }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useDecksStore, DECKS_DISPOSITION } from '@renderer/stores/decks';
import { useMixerStore, type XfaderSide } from '@renderer/stores/mixer';
import { paramKey, FADER_GAIN, FILTER_ACTIVE } from '@renderer/utils/sessionCore';
import ChannelKnob from '@renderer/components/mixer/ChannelKnob.vue';
import Knob from '@renderer/components/Knob.vue';
import { eqBandsInLayoutOrder } from '@renderer/utils/mixerLayout';
import { formatSeconds } from '@renderer/utils/paramDisplay';
import { useSettingsStore } from '@renderer/stores/settings';
import type { DeckId } from '@renderer/utils/types';
import { computed, reactive, watch, onUnmounted } from 'vue';
import { vuParam, smoothParam, stepPeak, type PeakState } from '@renderer/utils/meter';
import type { MixerParamSpec } from '@renderer/utils/sessionCore';

const decks = useDecksStore();
const mixer = useMixerStore();
const settings = useSettingsStore();

const KNOB_SIZE = 28;

const BAND_LABELS: Record<string, string> = {
  low: 'L',
  lowMid: 'LM',
  highMid: 'HM',
  high: 'H'
};

const eqBands = computed(() => eqBandsInLayoutOrder(mixer.eqSpecs));

function bandLabel(param: string): string {
  return BAND_LABELS[param] ?? param.slice(0, 2).toUpperCase();
}

const XFADER_ASSIGNS: { value: XfaderSide; short: string; label: string }[] = [
  { value: 'a', short: 'A', label: 'mixer.assignA' },
  { value: 'b', short: 'B', label: 'mixer.assignB' }
];

const deckParams = reactive<Record<DeckId, number>>({ A: 0, B: 0, C: 0, D: 0, E: 0 });
const deckPeaks = reactive<Record<DeckId, PeakState>>({
  A: { value: 0, holdMs: 0 },
  B: { value: 0, holdMs: 0 },
  C: { value: 0, holdMs: 0 },
  D: { value: 0, holdMs: 0 },
  E: { value: 0, holdMs: 0 }
});
let levelPollId: ReturnType<typeof setInterval> | null = null;

function startLevelPoll() {
  if (levelPollId !== null) return;
  levelPollId = setInterval(async () => {
    const levels = await mixer.getDeckLevels();
    for (const id of Object.keys(levels) as DeckId[]) {
      const [l, r] = levels[id];
      const newParam = vuParam(Math.max(l, r));
      deckParams[id] = smoothParam(deckParams[id], newParam);
      deckPeaks[id] = stepPeak(deckPeaks[id], newParam);
    }
  }, 33);
}

function stopLevelPoll() {
  if (levelPollId !== null) {
    clearInterval(levelPollId);
    levelPollId = null;
  }
  for (const id of Object.keys(deckParams) as DeckId[]) {
    deckParams[id] = 0;
    deckPeaks[id] = { value: 0, holdMs: 0 };
  }
}

watch(
  () => decks.anyDeckActive,
  (active) => {
    if (active) startLevelPoll();
    else stopLevelPoll();
  }
);

onUnmounted(stopLevelPoll);

function swarmChannelClass(deckId: DeckId) {
  if (!mixer.swarmMode || !mixer.swarmSelected[deckId]) return {};
  const decklist = mixer.activeDecks;
  const idx = decklist.indexOf(deckId);
  return {
    'mixer__channel--swarm-selected': true,
    'mixer__channel--swarm-no-left': idx > 0 && mixer.swarmSelected[decklist[idx - 1]],
    'mixer__channel--swarm-no-right':
      idx < decklist.length - 1 && mixer.swarmSelected[decklist[idx + 1]]
  };
}

function keyOf(spec: MixerParamSpec): string {
  return paramKey(spec.slot, spec.param);
}

function onInput(deckId: DeckId, spec: MixerParamSpec, event: Event) {
  if (!(event.target instanceof HTMLInputElement)) return;
  mixer.swarmAdjust(deckId, keyOf(spec), parseFloat(event.target.value));
}

function onReset(deckId: DeckId, spec: MixerParamSpec) {
  mixer.swarmReset(deckId, keyOf(spec), spec.defaultValue);
}
</script>

<style scoped>
.mixer {
  --mixer-master-width: 4.5em;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.15em;
  padding: 0.15em 0.3em;
  width: 100%;
}

.mixer__channels {
  display: flex;
  align-items: stretch;
  justify-content: center;
  gap: 0;
  width: 100%;
  min-width: 440px;
  flex: 1;
  min-height: 16em;
}

.mixer__channel {
  /* The cap, the track it rides and the CUE button below it all size from these,
     so the cap stays centred on the track and flush with the button. */
  --fader-track-width: 4px;
  --fader-track-border: 1px;
  --fader-cap-width: 28px;
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.2em;
  border-radius: 4px;
  border: 1px solid transparent;
  opacity: 1;
  transition:
    background 0.1s,
    border-color 0.1s,
    opacity 0.25s ease;
}

.mixer__channel--inactive {
  /* Visibility flips only after the fade-out finishes. Becoming active again
     flips it immediately (no delay declared here) so the fade-in is visible
     from the start. */
  opacity: 0;
  visibility: hidden;
  transition:
    opacity 0.25s ease,
    visibility 0s linear 0.25s;
}

.mixer__channel--swarm-selected {
  position: relative;
  z-index: 1;
}

/* On ::before at z-index -1 so it sits behind the channel's controls rather
   than tinting the sliders. */
.mixer__channel--swarm-selected::before {
  content: '';
  position: absolute;
  /* Over the channel's transparent border too, or two selected neighbours show a 2px gap. */
  inset: -1px;
  z-index: -1;
  /* Carries the whole highlight now that there is no outline, so it is stronger
     than the fill that used to sit inside one. */
  background: color-mix(in srgb, var(--color-accent-amber) 18%, transparent);
  border-radius: 4px;
  pointer-events: none;
}

/* Each drops only the corners on the side it meets a neighbour: `.mixer__channels`
   has no gap, so stretching one highlight over the other paints that strip twice
   and the overlap comes out brighter. */
.mixer__channel--swarm-no-right::before {
  border-top-right-radius: 0;
  border-bottom-right-radius: 0;
}

.mixer__channel--swarm-no-left::before {
  border-top-left-radius: 0;
  border-bottom-left-radius: 0;
}

.mixer__channel-label {
  font-size: 0.75em;
  font-weight: 700;
  letter-spacing: 0.03em;
}

.mixer__knobs {
  display: flex;
  flex-direction: column;
  gap: 0;
  width: 100%;
}

/* Three columns with the knob in the middle, so it centres on the strip whatever its
   label is, while the label still takes up space and cannot run into the next channel. */
.mixer__knob-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
}

.mixer__knob-row--send {
  margin-bottom: 0.15em;
}

.mixer__knob-row--filter {
  margin-top: 0.15em;
}

.mixer__knob-side {
  justify-self: end;
  margin-right: 0.35em;
  white-space: nowrap;
}

.mixer__knob-label {
  font-size: 0.5em;
  color: var(--color-muted);
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.mixer__fx-btn {
  background: transparent;
  border: 1px solid var(--color-border);
  color: var(--color-muted);
  font-family: var(--font);
  font-size: 0.55em;
  font-weight: 700;
  letter-spacing: 0.04em;
  padding: 0.25em 0.45em;
  border-radius: 3px;
  cursor: pointer;
  transition:
    background 0.1s,
    border-color 0.1s,
    color 0.1s;
}

.mixer__fx-btn:hover:not(.mixer__fx-btn--active) {
  border-color: var(--color-border-hover);
  color: var(--color-text);
  background: var(--toggle-hover-fill);
}

.mixer__fx-btn--active {
  border-color: var(--fader-accent);
  color: var(--fader-accent);
  background: color-mix(in srgb, var(--fader-accent) var(--toggle-on-fill), transparent);
}

.mixer__fx-btn--active:hover {
  background: color-mix(in srgb, var(--fader-accent) var(--toggle-on-fill-hover), transparent);
}

.mixer__fader-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: stretch;
  width: 100%;
  flex: 1;
  min-height: 0;
}

.mixer__fader {
  grid-column: 2;
}

.mixer__meter {
  justify-self: start;
  margin-left: 3px;
}

.mixer__meter {
  width: 5px;
  height: 100%;
  background: linear-gradient(
    to top,
    #22c55e 0%,
    #22c55e 65%,
    #facc15 80%,
    var(--color-danger) 92%,
    var(--color-danger) 100%
  );
  border-radius: 2px;
  position: relative;
  overflow: hidden;
}

.mixer__meter-mask {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  background: #000;
}

.mixer__meter-peak {
  position: absolute;
  left: 0;
  right: 0;
  height: 2px;
  background: #fff;
  transform: translateY(100%);
}

.mixer__fader {
  --slider-thumb-length: 20px;
  /* The cap's shadow, which reads as part of it. */
  --slider-thumb-grace: 4px;
  -webkit-appearance: none;
  appearance: none;
  writing-mode: vertical-lr;
  direction: rtl;
  width: 30px;
  height: 100%;
  cursor: pointer;
  background: transparent;
  padding: 0;
}

/* `*` does not match a slider pseudo-element, so the global border-box never
   reaches these two and their borders would otherwise sit outside the width. */
.mixer__fader::-webkit-slider-runnable-track {
  box-sizing: border-box;
  width: var(--fader-track-width);
  background: #111;
  border: var(--fader-track-border) solid #282828;
  border-radius: 2px;
}

.mixer__fader::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  box-sizing: border-box;
  width: var(--fader-cap-width);
  height: var(--slider-thumb-length);
  background: linear-gradient(
    to bottom,
    #303030 0%,
    #303030 38%,
    #be1c1c 38%,
    #be1c1c 62%,
    #303030 62%,
    #303030 100%
  );
  border-radius: 2px;
  border-top: 1px solid #555;
  border-bottom: 1px solid #1a1a1a;
  border-left: 1px solid #444;
  border-right: 1px solid #444;
  cursor: grab;
  /* Measured against the track's content box, which is what the cap is anchored
     to: its borders sit outside the width the cap is offset from. */
  margin-left: calc(
    (var(--fader-track-width) - 2 * var(--fader-track-border) - var(--fader-cap-width)) / 2
  );
  box-shadow:
    0 3px 7px rgba(0, 0, 0, 0.8),
    inset 0 1px 0 rgba(255, 255, 255, 0.06);
}

.mixer__assign {
  display: flex;
  gap: 1px;
}

.mixer__assign-btn {
  background: transparent;
  border: 1px solid var(--color-border);
  color: var(--color-muted);
  font-family: var(--font);
  font-size: 0.55em;
  font-weight: 700;
  letter-spacing: 0.04em;
  padding: 0.25em 0.45em;
  border-radius: 3px;
  cursor: pointer;
  transition:
    background 0.1s,
    border-color 0.1s,
    color 0.1s;
}

.mixer__assign-btn:hover:not(.mixer__assign-btn--active) {
  border-color: var(--color-border-hover);
  color: var(--color-text);
  background: var(--toggle-hover-fill);
}

.mixer__assign-btn--active {
  border-color: var(--fader-accent);
  color: var(--fader-accent);
  background: color-mix(in srgb, var(--fader-accent) var(--toggle-on-fill), transparent);
}

.mixer__assign-btn--active:hover {
  background: color-mix(in srgb, var(--fader-accent) var(--toggle-on-fill-hover), transparent);
}

/* Built from the strip's own title and knob rows, so every knob lands on a strip knob's row. */
.mixer__master {
  flex: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.2em;
  width: var(--mixer-master-width);
}

.mixer__master-knob {
  grid-column: 2;
  position: relative;
  display: flex;
}

/* Out of the flow, so the label sits under its knob without making the row taller than
   the strip rows it lines up with. */
.mixer__master-label {
  position: absolute;
  top: 100%;
  left: 50%;
  transform: translateX(-50%);
  margin-top: 0.3em;
  white-space: nowrap;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.mixer__knob-spacer {
  grid-column: 2;
  width: var(--mixer-knob-size);
  height: var(--mixer-knob-size);
}

/* Offset by the master column, so the crossfader stays centred under the strips. */
.mixer__xfader {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.6em;
  padding: 0.15em 0.8em 0 calc(0.8em + var(--mixer-master-width));
}

.mixer__xfader-end {
  font-size: 0.5em;
  color: var(--color-muted);
  letter-spacing: 0.04em;
}

/* The channel fader's cap and track, laid on its side: a crossfader is a fader,
   not a sweep, so it reads as one rather than borrowing the filter's knurl. */
.mixer__xfader-slider {
  --slider-thumb-length: 20px;
  -webkit-appearance: none;
  appearance: none;
  width: 100%;
  max-width: 16em;
  height: 28px;
  cursor: pointer;
  background: transparent;
  padding: 0;
}

.mixer__xfader-slider::-webkit-slider-runnable-track {
  height: 4px;
  background: #111;
  border: 1px solid #282828;
  border-radius: 2px;
}

.mixer__xfader-slider::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: var(--slider-thumb-length);
  height: 28px;
  background: linear-gradient(
    to right,
    #303030 0%,
    #303030 38%,
    #be1c1c 38%,
    #be1c1c 62%,
    #303030 62%,
    #303030 100%
  );
  border-radius: 2px;
  border-left: 1px solid #555;
  border-right: 1px solid #1a1a1a;
  border-top: 1px solid #444;
  border-bottom: 1px solid #444;
  cursor: grab;
  margin-top: -11px;
  box-shadow:
    0 3px 7px rgba(0, 0, 0, 0.8),
    inset 0 1px 0 rgba(255, 255, 255, 0.06);
}

.mixer__cue-btn {
  background: transparent;
  border: 1px solid var(--color-border);
  color: var(--color-muted);
  font-family: var(--font);
  font-size: 0.6em;
  font-weight: 600;
  letter-spacing: 0.02em;
  width: var(--fader-cap-width);
  padding: 0.3em 0;
  border-radius: 3px;
  cursor: pointer;
  transition:
    background 0.1s,
    border-color 0.1s,
    color 0.1s;
}

.mixer__cue-btn:hover:not(.mixer__cue-btn--active) {
  border-color: var(--color-border-hover);
  color: var(--color-text);
  background: var(--toggle-hover-fill);
}

.mixer__cue-btn--active {
  border-color: var(--color-cue);
  color: var(--color-cue);
  background: color-mix(in srgb, var(--color-cue) var(--toggle-on-fill), transparent);
}

.mixer__cue-btn--active:hover {
  background: color-mix(in srgb, var(--color-cue) var(--toggle-on-fill-hover), transparent);
}
</style>
