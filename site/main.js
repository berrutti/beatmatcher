const REPO = 'berrutti/beatmatcher';

const DECK_COLORS = { A: '#3b82f6', B: '#f97316', C: '#22c55e', D: '#d631b0' };

const KEYMAP = {
  A: { nudgeBack: 'e', nudgeForward: 'r', cue: 'd', play: 'f', loopIn: 'c', loopOut: 'v' },
  B: { nudgeBack: 'y', nudgeForward: 'u', cue: 'h', play: 'j', loopIn: 'n', loopOut: 'm' },
  C: { nudgeBack: 'q', nudgeForward: 'w', cue: 'a', play: 's', loopIn: 'z', loopOut: 'x' },
  D: { nudgeBack: 'i', nudgeForward: 'o', cue: 'k', play: 'l', loopIn: ',', loopOut: '.' }
};

const ROLE_LABELS = {
  nudgeBack: { short: 'NUDGE −', long: 'Nudge back' },
  nudgeForward: { short: 'NUDGE +', long: 'Nudge forward' },
  cue: { short: 'CUE', long: 'CUE' },
  play: { short: 'PLAY', long: 'Play' },
  loopIn: { short: 'IN', long: 'Loop in' },
  loopOut: { short: 'OUT', long: 'Loop out' }
};

const KEYBOARD_ROWS = ['qwertyuiop', 'asdfghjkl;', 'zxcvbnm,./'];

const CODE_TO_CHAR = { Comma: ',', Period: '.', Slash: '/', Semicolon: ';' };

const TOUR_STOPS = [
  { step: 'intro', region: null, hold: [0.06, 0.14] },
  { step: 'waveforms', region: 'waveforms', hold: [0.24, 0.32] },
  { step: 'deck', region: 'deck', hold: [0.42, 0.5] },
  { step: 'mixer', region: 'mixer', hold: [0.6, 0.68] },
  { step: 'library', region: 'library', hold: [0.78, 0.86] },
  { step: 'outro', region: null, hold: [0.94, 1] }
];

// Fractions of the viewport each kind of stop frames its region into, matching where the
// stylesheet puts that stop's caption.
const FULL_BOX = { left: 0.04, right: 0.96, top: 0.27, bottom: 0.95 };
const SIDE_BOX = { left: 0.39, right: 0.96, top: 0.12, bottom: 0.9 };
const BOTTOM_BOX = { left: 0.04, right: 0.96, top: 0.1, bottom: 0.56 };

// The captures are 2x, so past this the zoom starts showing pixels.
const MAX_ZOOM = 2.4;
const CAPTION_FADE = 0.05;

const STATEMENT_LIT_BY = 0.8;

// Covers how far a nav link lands from its section's page.
const PAGE_SLACK = 0.15;
const PAGE_MIN_STEP = 0.25;
const PAGE_MARGIN_PX = 24;
const PAGE_TURN_MS = { perScreen: 800, min: 900, max: 1600 };

const WHEEL_GAP_MS = 160;
const WHEEL_SETTLE_MS = 500;
const WHEEL_NOISE_PX = 2;
const WHEEL_RISE_PX = 30;
const WHEEL_LINE_PX = 16;

const HERO_BPM = 124;
const HERO_STAGES = [
  { name: 'drifting', seconds: 4.5 },
  { name: 'nudging', seconds: 3 },
  { name: 'beatmatched', seconds: 4.5 }
];

const TIMELINE = [
  {
    deck: 'A',
    clips: [
      [0, 0.44],
      [0.7, 1]
    ],
    fader: [
      [0, 0.9],
      [0.32, 0.9],
      [0.44, 0],
      [0.7, 0],
      [0.8, 0.85],
      [1, 0.85]
    ]
  },
  {
    deck: 'B',
    clips: [[0.28, 0.8]],
    fader: [
      [0, 0],
      [0.28, 0],
      [0.42, 0.9],
      [0.7, 0.9],
      [0.8, 0],
      [1, 0]
    ]
  },
  {
    deck: 'C',
    clips: [
      [0.08, 0.34],
      [0.52, 0.9]
    ],
    fader: [
      [0, 0],
      [0.08, 0.5],
      [0.34, 0.2],
      [0.52, 0.2],
      [0.62, 0.7],
      [0.9, 0.4],
      [1, 0]
    ]
  },
  {
    deck: 'D',
    clips: [[0.6, 0.94]],
    fader: [
      [0, 0],
      [0.6, 0],
      [0.72, 0.6],
      [0.94, 0.6],
      [1, 0]
    ]
  }
];

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const scrollHandlers = [];
let scrollScheduled = false;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function lerp(from, to, amount) {
  return from + (to - from) * amount;
}

function easeInOut(amount) {
  return amount < 0.5 ? 4 * amount ** 3 : 1 - (-2 * amount + 2) ** 3 / 2;
}

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

function releases() {
  return Array.isArray(window.beatmatcherHistory) ? window.beatmatcherHistory : [];
}

function latestWith(name) {
  return releases().find((release) => release.shots[name]) ?? null;
}

// A re-capture keeps its file name, so without the stamp a browser keeps showing the last one.
function shotUrl(release, name) {
  const stamp = encodeURIComponent(release.capturedAt);
  return `shots/${release.dir}/${release.shots[name].file}?v=${stamp}`;
}

function formatDate(iso) {
  return new Intl.DateTimeFormat('en', { year: 'numeric', month: 'long', day: 'numeric' }).format(
    new Date(iso)
  );
}

function runScrollHandlers() {
  scrollScheduled = false;
  for (const handler of scrollHandlers) handler();
}

function scheduleScroll() {
  if (scrollScheduled) return;
  scrollScheduled = true;
  requestAnimationFrame(runScrollHandlers);
}

function sectionProgress(section) {
  const rect = section.getBoundingClientRect();
  const travel = rect.height - window.innerHeight;
  return travel > 0 ? clamp(-rect.top / travel, 0, 1) : 0;
}

function svgElement(name, attributes = {}) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  return element;
}

function setupShots() {
  for (const image of document.querySelectorAll('img[data-shot]')) {
    const name = image.dataset.shot;
    const release = latestWith(name);
    if (!release) continue;
    const shot = release.shots[name];
    image.src = shotUrl(release, name);
    image.width = shot.width;
    image.height = shot.height;
    image.hidden = false;
  }
  const timeline = document.querySelector('[data-timeline]');
  if (timeline && latestWith('session')) timeline.style.display = 'none';
  const editFallback = document.querySelector('[data-edit-fallback]');
  if (editFallback && latestWith('edit')) editFallback.hidden = true;
}

function presence(stop, progress) {
  const [start, end] = stop.hold;
  if (progress >= start && progress <= end) return 1;
  const distance = progress < start ? start - progress : progress - end;
  return clamp(1 - distance / CAPTION_FADE, 0, 1);
}

function tourStops(shot) {
  // A view captured without one of these panels has nothing for its stop to frame.
  return TOUR_STOPS.filter((stop) => !stop.region || shot.regions[stop.region]);
}

function setupTour() {
  const section = document.querySelector('.tour');
  const image = document.querySelector('[data-tour-shot]');
  const tilt = document.querySelector('[data-tour-tilt]');
  const focus = document.querySelector('[data-tour-focus]');
  const scrim = document.querySelector('[data-tour-scrim]');
  const dotList = document.querySelector('[data-tour-dots]');
  const release = latestWith('performance');
  if (!section || !image || !tilt || !focus || !scrim || !dotList || !release) return;

  const shot = release.shots.performance;
  const aspect = shot.height / shot.width;
  const wide = window.matchMedia('(min-aspect-ratio: 6/5)');
  const stops = tourStops(shot);
  const captions = stops.map((stop) =>
    document.querySelector(`.tour__caption[data-step="${stop.step}"]`)
  );

  const dots = stops.map((stop) => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tour__dot';
    button.setAttribute('aria-label', stop.step);
    button.addEventListener('click', () => {
      const mid = (stop.hold[0] + stop.hold[1]) / 2;
      const top = section.offsetTop + mid * (section.offsetHeight - window.innerHeight);
      window.scrollTo({ top, behavior: reducedMotion.matches ? 'auto' : 'smooth' });
    });
    item.append(button);
    dotList.append(item);
    return button;
  });

  function regionOf(stop) {
    return stop.region ? (shot.regions[stop.region] ?? null) : null;
  }

  function camera(stop, width, height) {
    const region = regionOf(stop);
    const [x, y, regionWidth, regionHeight] = region ?? [0, 0, 1, 1];
    const box = region ? (wide.matches ? SIDE_BOX : BOTTOM_BOX) : FULL_BOX;
    const boxWidth = (box.right - box.left) * width;
    const boxHeight = (box.bottom - box.top) * height;
    const fit = Math.min(
      boxWidth / (regionWidth * width),
      boxHeight / (regionHeight * width * aspect)
    );
    return {
      scale: Math.min(fit, MAX_ZOOM),
      centerX: x + regionWidth / 2,
      centerY: y + regionHeight / 2,
      targetX: ((box.left + box.right) / 2) * width,
      targetY: ((box.top + box.bottom) / 2) * height
    };
  }

  function blend(from, to, amount) {
    return {
      scale: Math.exp(lerp(Math.log(from.scale), Math.log(to.scale), amount)),
      centerX: lerp(from.centerX, to.centerX, amount),
      centerY: lerp(from.centerY, to.centerY, amount),
      targetX: lerp(from.targetX, to.targetX, amount),
      targetY: lerp(from.targetY, to.targetY, amount)
    };
  }

  function cameraAt(progress, width, height) {
    const cameras = stops.map((stop) => camera(stop, width, height));
    for (let index = 0; index < stops.length - 1; index += 1) {
      const current = stops[index];
      const next = stops[index + 1];
      if (progress <= current.hold[1]) return cameras[index];
      if (progress < next.hold[0]) {
        const amount = (progress - current.hold[1]) / (next.hold[0] - current.hold[1]);
        return blend(cameras[index], cameras[index + 1], easeInOut(amount));
      }
    }
    return cameras[cameras.length - 1];
  }

  function update() {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const progress = sectionProgress(section);
    const view = cameraAt(progress, width, height);
    const offsetX = view.targetX - view.centerX * width * view.scale;
    const offsetY = view.targetY - view.centerY * width * aspect * view.scale;

    image.style.width = `${width}px`;
    image.style.transform = `translate3d(${offsetX}px, ${offsetY}px, 0) scale(${view.scale})`;

    const intro = reducedMotion.matches ? 0 : 1 - clamp(progress / stops[0].hold[0], 0, 1);
    tilt.style.transform = `perspective(1600px) translateY(${intro * 10}vh) rotateX(${intro * 24}deg) scale(${1 - intro * 0.12})`;

    let strongest = 0;
    let focusIndex = -1;
    stops.forEach((stop, index) => {
      const amount = presence(stop, progress);
      const caption = captions[index];
      if (caption) {
        caption.style.opacity = String(amount);
        caption.style.setProperty('--shift', `${(1 - amount) * 36}px`);
      }
      if (amount > strongest) {
        strongest = amount;
        focusIndex = index;
      }
    });
    dots.forEach((dot, index) => dot.classList.toggle('is-active', index === focusIndex));

    const focused = focusIndex >= 0 ? regionOf(stops[focusIndex]) : null;
    scrim.style.opacity = focused ? String(strongest) : '0';
    if (focused) {
      const [x, y, regionWidth, regionHeight] = focused;
      const scaledWidth = width * view.scale;
      const scaledHeight = width * aspect * view.scale;
      focus.style.opacity = String(strongest);
      focus.style.transform = `translate3d(${offsetX + x * scaledWidth}px, ${offsetY + y * scaledHeight}px, 0)`;
      focus.style.width = `${regionWidth * scaledWidth}px`;
      focus.style.height = `${regionHeight * scaledHeight}px`;
      const accent = captions[focusIndex]?.style.getPropertyValue('--accent');
      if (accent) focus.style.setProperty('--accent', accent);
    } else {
      focus.style.opacity = '0';
    }
  }

  scrollHandlers.push(update);
}

function setupStatement() {
  const section = document.querySelector('[data-statement]');
  const text = document.querySelector('[data-statement-text]');
  if (!section || !text) return;
  const words = text.textContent.trim().split(/\s+/);
  text.textContent = '';
  const spans = words.map((word) => {
    const span = document.createElement('span');
    span.className = 'statement__word';
    if (/^(no|sync|button\.)$/i.test(word)) span.classList.add('is-accent');
    span.textContent = word;
    text.append(span);
    return span;
  });
  scrollHandlers.push(() => {
    const lit = Math.round(clamp(sectionProgress(section) / STATEMENT_LIT_BY, 0, 1) * spans.length);
    spans.forEach((span, index) => span.classList.toggle('is-lit', index < lit));
  });
}

function heroDriftRate() {
  const random = Math.random();
  const size = 0.7 + random * 0.9;
  return random < 0.5 ? size : -size;
}

function setupHeroWaves() {
  const canvas = document.querySelector('[data-waves]');
  const hero = document.querySelector('.hero');
  const readoutB = document.querySelector('[data-readout-b]');
  const state = document.querySelector('[data-readout-state]');
  if (!canvas || !hero || !readoutB || !state) return;
  const context = canvas.getContext('2d');
  if (!context) return;

  const beatSeconds = 60 / HERO_BPM;
  const phaseSpeed = (2 * Math.PI) / (4 * beatSeconds);
  const cycleSeconds = HERO_STAGES.reduce((total, stage) => total + stage.seconds, 0);
  const started = performance.now();
  let visible = true;
  let driftRate = heroDriftRate();
  let driftStart = Math.random() * Math.PI * 2;
  let matchFrom = 0;
  let lastStage = '';

  function stageAt(elapsed) {
    let remaining = elapsed % cycleSeconds;
    for (const stage of HERO_STAGES) {
      if (remaining < stage.seconds) return { name: stage.name, amount: remaining / stage.seconds };
      remaining -= stage.seconds;
    }
    return { name: 'beatmatched', amount: 1 };
  }

  function offsetAt(stage, elapsed) {
    const local = elapsed % cycleSeconds;
    if (stage.name === 'drifting') return driftStart + driftRate * local;
    if (stage.name === 'nudging') {
      const target = Math.round(matchFrom / (2 * Math.PI)) * 2 * Math.PI;
      return lerp(matchFrom, target, easeInOut(stage.amount));
    }
    return 0;
  }

  function drawWave(width, height, phase, color, strength) {
    const middle = height * 0.62;
    const amplitude = height * 0.17;
    const wavelength = width / 3.2;
    for (let strand = 0; strand < 5; strand += 1) {
      context.beginPath();
      for (let x = 0; x <= width; x += 6) {
        const envelope = Math.sin((Math.PI * x) / width) ** 0.7;
        const y =
          middle +
          Math.sin(((2 * Math.PI) / wavelength) * x + phase + strand * 0.16) *
            amplitude *
            envelope *
            (1 - strand * 0.09);
        if (x === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      }
      context.strokeStyle = color;
      context.globalAlpha = strand === 0 ? 0.85 * strength : 0.28 * strength;
      context.lineWidth = strand === 0 ? 3 : 1.2;
      context.stroke();
      if (strand === 0) {
        context.globalAlpha = 0.07 * strength;
        context.lineWidth = 26;
        context.stroke();
      }
    }
  }

  function draw(now) {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width === 0 || height === 0) return;
    const ratio = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * ratio)) canvas.width = Math.round(width * ratio);
    if (canvas.height !== Math.round(height * ratio)) canvas.height = Math.round(height * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    context.globalCompositeOperation = 'lighter';

    const elapsed = reducedMotion.matches ? cycleSeconds - 1 : (now - started) / 1000;
    const stage = stageAt(elapsed);
    if (stage.name !== lastStage) {
      // Drifts away from the lock it just held, so the waves never jump.
      if (stage.name === 'drifting' && lastStage !== '') {
        driftRate = heroDriftRate();
        driftStart = 0;
      }
      if (stage.name === 'nudging') {
        matchFrom = driftStart + driftRate * HERO_STAGES[0].seconds;
      }
      state.textContent = stage.name;
      state.classList.toggle('is-locked', stage.name === 'beatmatched');
      lastStage = stage.name;
    }

    const phase = reducedMotion.matches ? 0 : -phaseSpeed * elapsed;
    const offset = offsetAt(stage, elapsed);
    const bpmOffset = stage.name === 'drifting' ? driftRate * 1.6 : 0;
    const nudgingBpm = lerp(driftRate * 1.6, 0, easeInOut(stage.amount));
    const shownBpm = HERO_BPM + (stage.name === 'nudging' ? nudgingBpm : bpmOffset);
    readoutB.textContent = shownBpm.toFixed(2);

    const locked = stage.name === 'beatmatched';
    drawWave(width, height, phase, '#38bdf8', locked ? 1 : 0.9);
    drawWave(width, height, phase + offset, '#f97316', locked ? 1 : 0.9);
    context.globalAlpha = 1;
    context.globalCompositeOperation = 'source-over';
  }

  function frame(now) {
    if (visible) draw(now);
    if (!reducedMotion.matches) requestAnimationFrame(frame);
  }

  new IntersectionObserver((entries) => {
    const wasVisible = visible;
    visible = entries.some((entry) => entry.isIntersecting);
    if (visible && !wasVisible && reducedMotion.matches) draw(performance.now());
  }).observe(hero);

  window.addEventListener('resize', () => draw(performance.now()));
  requestAnimationFrame(frame);
}

function keyBindings() {
  const bindings = new Map();
  for (const [deck, roles] of Object.entries(KEYMAP)) {
    for (const [role, key] of Object.entries(roles)) bindings.set(key, { deck, role });
  }
  return bindings;
}

function setupKeyboard() {
  const keyboard = document.querySelector('[data-keyboard]');
  const readout = document.querySelector('[data-key-readout]');
  if (!keyboard || !readout) return;
  const bindings = keyBindings();
  const keys = new Map();
  let touched = false;

  for (const row of KEYBOARD_ROWS) {
    const rowElement = document.createElement('div');
    rowElement.className = 'keyboard__row';
    for (const char of row) {
      const binding = bindings.get(char);
      const key = document.createElement('div');
      key.className = binding ? 'key key--mapped' : 'key key--idle';
      const label = document.createElement('span');
      label.className = 'key__char';
      label.textContent = char;
      key.append(label);
      if (binding) {
        key.style.setProperty('--key-color', DECK_COLORS[binding.deck]);
        const role = document.createElement('span');
        role.className = 'key__role';
        role.textContent = ROLE_LABELS[binding.role].short;
        key.append(role);
        key.addEventListener('pointerdown', () => press(char, true));
        key.addEventListener('pointerup', () => release(char));
        key.addEventListener('pointerleave', () => release(char));
      }
      keys.set(char, key);
      rowElement.append(key);
    }
    keyboard.append(rowElement);
  }

  function press(char, byUser) {
    const binding = bindings.get(char);
    const key = keys.get(char);
    if (!binding || !key) return;
    if (byUser) touched = true;
    key.classList.add('is-down');
    readout.textContent = `Deck ${binding.deck} · ${ROLE_LABELS[binding.role].long}`;
    readout.style.setProperty('--readout-color', DECK_COLORS[binding.deck]);
  }

  function release(char) {
    keys.get(char)?.classList.remove('is-down');
  }

  function charOf(event) {
    if (event.code.startsWith('Key')) return event.code.slice(3).toLowerCase();
    return CODE_TO_CHAR[event.code] ?? null;
  }

  function ignored(event) {
    const target = event.target;
    return (
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      (target instanceof HTMLElement && (target.isContentEditable || target.tagName === 'INPUT'))
    );
  }

  window.addEventListener('keydown', (event) => {
    if (ignored(event) || event.repeat) return;
    const char = charOf(event);
    if (char) press(char, true);
  });

  window.addEventListener('keyup', (event) => {
    const char = charOf(event);
    if (char) release(char);
  });

  const demo = ['d', 'f', 'h', 'j', 'r', 'u', 'c', 'v', 'a', 's', 'k', 'l', 'y', 'e'];
  let demoIndex = 0;
  let demoTimer = 0;

  function demoStep() {
    if (touched) {
      window.clearInterval(demoTimer);
      return;
    }
    const char = demo[demoIndex % demo.length];
    demoIndex += 1;
    press(char, false);
    window.setTimeout(() => release(char), 260);
  }

  new IntersectionObserver((entries) => {
    const visible = entries.some((entry) => entry.isIntersecting);
    window.clearInterval(demoTimer);
    if (visible && !touched && !reducedMotion.matches)
      demoTimer = window.setInterval(demoStep, 700);
  }).observe(keyboard);
}

function setupPlatter() {
  const disc = document.querySelector('[data-platter]');
  const note = document.querySelector('[data-rpm-note]');
  const buttons = document.querySelectorAll('[data-rpm]');
  if (!disc || !note) return;
  const speeds = {
    33: { revolution: '1.8s', note: 'One turn of the jog covers 1.8 seconds of audio.' },
    45: { revolution: '1.333s', note: 'One turn of the jog covers 1.33 seconds of audio.' }
  };
  for (const button of buttons) {
    button.addEventListener('click', () => {
      const speed = speeds[button.dataset.rpm];
      if (!speed) return;
      disc.style.setProperty('--revolution', speed.revolution);
      note.textContent = speed.note;
      for (const other of buttons) {
        other.classList.toggle('rpm__button--active', other === button);
      }
    });
  }
}

function waveformPath(random, left, right, middle, height, step) {
  const parts = [];
  for (let x = left; x <= right; x += step) {
    const beat = Math.abs(Math.sin(((x - left) / 18) * Math.PI)) ** 6;
    const level = clamp(0.25 + random() * 0.35 + beat * 0.5, 0, 1) * (height / 2);
    parts.push(`M${x.toFixed(1)} ${(middle - level).toFixed(1)}V${(middle + level).toFixed(1)}`);
  }
  return parts.join('');
}

function setupTimeline() {
  const svg = document.querySelector('[data-timeline]');
  if (!svg) return;
  const random = seededRandom(124);
  const left = 160;
  const right = 1180;
  const span = right - left;
  const rowHeight = 122;
  const top = 46;

  for (let x = left; x <= right; x += span / 32) {
    svg.append(
      svgElement('line', {
        x1: x,
        x2: x,
        y1: 18,
        y2: (x - left) % (span / 8) < 1 ? 34 : 28,
        stroke: 'rgba(255,255,255,0.25)'
      })
    );
  }

  TIMELINE.forEach((row, index) => {
    const color = DECK_COLORS[row.deck];
    const clipTop = top + index * rowHeight;
    const clipHeight = 70;
    const laneTop = clipTop + clipHeight + 10;
    const laneHeight = 30;

    const deckLabel = svgElement('text', {
      x: 40,
      y: clipTop + 46,
      fill: color,
      'font-size': 30,
      'font-weight': 700,
      'font-family': 'Jost, sans-serif'
    });
    deckLabel.textContent = row.deck;
    const laneLabel = svgElement('text', {
      x: 40,
      y: laneTop + 20,
      fill: 'rgba(255,255,255,0.4)',
      'font-size': 12,
      'letter-spacing': 2,
      'font-family': 'Jost, sans-serif'
    });
    laneLabel.textContent = 'FADER';
    svg.append(deckLabel, laneLabel);
    svg.append(
      svgElement('rect', {
        x: left,
        y: laneTop,
        width: span,
        height: laneHeight,
        rx: 6,
        fill: 'rgba(255,255,255,0.03)'
      })
    );

    for (const [start, end] of row.clips) {
      const clipLeft = left + start * span;
      const clipRight = left + end * span;
      svg.append(
        svgElement('rect', {
          x: clipLeft,
          y: clipTop,
          width: clipRight - clipLeft,
          height: clipHeight,
          rx: 8,
          fill: color,
          'fill-opacity': 0.12,
          stroke: color,
          'stroke-opacity': 0.55
        })
      );
      svg.append(
        svgElement('path', {
          d: waveformPath(random, clipLeft + 6, clipRight - 6, clipTop + clipHeight / 2, 56, 4),
          stroke: color,
          'stroke-width': 2,
          'stroke-opacity': 0.85
        })
      );
    }

    const points = row.fader
      .map(
        ([at, value]) =>
          `${left + at * span},${laneTop + laneHeight - 4 - value * (laneHeight - 8)}`
      )
      .join(' ');
    svg.append(svgElement('polyline', { points, fill: 'none', stroke: color, 'stroke-width': 2 }));
  });

  const playhead = svgElement('g', { class: 'timeline__playhead' });
  playhead.append(
    svgElement('line', { x1: left, x2: left, y1: 14, y2: 540, stroke: '#fff', 'stroke-width': 2 })
  );
  playhead.append(svgElement('path', { d: `M${left - 7} 10h14l-7 10z`, fill: '#fff' }));
  svg.append(playhead);
}

function setupEditGrid() {
  const svg = document.querySelector('[data-grid]');
  if (!svg) return;
  const random = seededRandom(8);
  for (let x = 0; x <= 600; x += 37.5) {
    const bar = Math.round(x / 37.5) % 4 === 0;
    svg.append(
      svgElement('line', {
        x1: x,
        x2: x,
        y1: 0,
        y2: 120,
        stroke: bar ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.14)'
      })
    );
  }
  svg.append(
    svgElement('path', {
      d: waveformPath(random, 2, 598, 60, 92, 3),
      stroke: '#a855f7',
      'stroke-width': 1.6,
      'stroke-opacity': 0.9
    })
  );
  svg.append(svgElement('path', { d: 'M150 0h14l-7 12z', fill: '#eab308' }));
}

function setupHistory() {
  const frame = document.querySelector('[data-history-frame]');
  const range = document.querySelector('[data-history-range]');
  const ticks = document.querySelector('[data-history-ticks]');
  const version = document.querySelector('[data-history-version]');
  const date = document.querySelector('[data-history-date]');
  const views = document.querySelector('[data-history-views]');
  const controls = document.querySelector('[data-history-controls]');
  const play = document.querySelector('[data-history-play]');
  const section = document.querySelector('.history');
  if (!frame || !range || !ticks || !version || !date || !views || !controls || !play) return;

  const list = [...releases()].reverse();
  if (list.length === 0) {
    section?.setAttribute('hidden', '');
    return;
  }

  const newest = list[list.length - 1].shots.performance;
  if (newest) frame.style.setProperty('--frame-aspect', `${newest.width} / ${newest.height}`);

  const viewNames = ['performance', 'edit', 'session'].filter((name) =>
    list.some((release) => release.shots[name])
  );
  let view = 'performance';
  let index = list.length - 1;
  let playTimer = 0;

  const images = list.map((release) => {
    const image = document.createElement('img');
    image.className = 'history__image';
    image.alt = `beatmatcher ${release.label}`;
    image.decoding = 'async';
    frame.append(image);
    return image;
  });

  function shotNameFor(release) {
    return release.shots[view] ? view : 'performance';
  }

  function load(position) {
    const release = list[position];
    const image = images[position];
    if (!release || !image) return;
    const source = shotUrl(release, shotNameFor(release));
    if (image.getAttribute('src') !== source) image.src = source;
  }

  function render() {
    const release = list[index];
    load(index);
    load(index - 1);
    load(index + 1);
    images.forEach((image, position) => image.classList.toggle('is-current', position === index));
    version.textContent = release.label;
    date.textContent = formatDate(release.capturedAt);
    range.value = String(index);
    for (const button of views.querySelectorAll('button')) {
      button.classList.toggle('is-active', button.dataset.view === view);
    }
  }

  range.max = String(list.length - 1);
  controls.hidden = list.length < 2;
  const labelEvery = Math.max(1, Math.ceil(list.length / 7));
  list.forEach((release, position) => {
    const tick = document.createElement('li');
    const shown = position % labelEvery === 0 || position === list.length - 1;
    tick.textContent = shown ? release.label : '';
    ticks.append(tick);
  });

  range.addEventListener('input', () => {
    index = Number(range.value);
    render();
  });

  function stopPlaying() {
    window.clearInterval(playTimer);
    playTimer = 0;
    play.textContent = 'Play';
  }

  play.addEventListener('click', () => {
    if (playTimer) {
      stopPlaying();
      return;
    }
    index = 0;
    render();
    play.textContent = 'Pause';
    playTimer = window.setInterval(() => {
      if (index >= list.length - 1) {
        stopPlaying();
        return;
      }
      index += 1;
      render();
    }, 1100);
  });

  if (viewNames.length > 1) {
    for (const name of viewNames) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'history__view';
      button.dataset.view = name;
      button.textContent = name;
      button.addEventListener('click', () => {
        view = name;
        render();
      });
      views.append(button);
    }
  }

  render();
}

function setupRise() {
  const elements = document.querySelectorAll('.rise');
  if (!('IntersectionObserver' in window)) {
    for (const element of elements) element.classList.add('is-visible');
    return;
  }
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('is-visible');
        observer.unobserve(entry.target);
      }
    },
    { rootMargin: '0px 0px -8% 0px', threshold: 0.12 }
  );
  for (const element of elements) observer.observe(element);
}

function heldPages(section, holds) {
  const travel = section.offsetHeight - window.innerHeight;
  return holds.map(([start, end]) => ({
    start: section.offsetTop + start * travel,
    end: section.offsetTop + end * travel
  }));
}

function spreadPages(first, last, reach) {
  const steps = Math.ceil((last - first) / reach);
  return [...Array(steps + 1).keys()].map((index) => {
    const position = lerp(first, last, index / steps);
    return { start: position, end: position };
  });
}

function heroPages(hero, reach) {
  const overflow = hero.offsetHeight - window.innerHeight;
  if (overflow <= 0) return [{ start: 0, end: 0 }];
  return spreadPages(0, Math.max(overflow, PAGE_MIN_STEP * window.innerHeight), reach);
}

function contentPages(section, navHeight, reach) {
  // Offsets rather than client rects, which include the shift of a block that has yet to rise.
  const blocks = [...section.children].filter((child) => child.offsetHeight > 0);
  if (blocks.length === 0) return [];
  const screen = window.innerHeight;
  const top = Math.min(...blocks.map((block) => block.offsetTop));
  const bottom = Math.max(...blocks.map((block) => block.offsetTop + block.offsetHeight));
  if (bottom - top <= screen - navHeight) {
    const centered = (top + bottom - navHeight - screen) / 2;
    return [{ start: centered, end: centered }];
  }
  const last = bottom + PAGE_MARGIN_PX - screen;
  const first = Math.min(top - navHeight - PAGE_MARGIN_PX, last - PAGE_MIN_STEP * screen);
  return spreadPages(first, last, reach);
}

function setupPaging() {
  const nav = document.querySelector('.nav');
  const tour = document.querySelector('.tour');
  if (!nav || !tour) return;
  const sections = [...document.querySelectorAll('.hero, body > section')];
  const performanceShot = latestWith('performance')?.shots.performance;
  const tourHolds = performanceShot ? tourStops(performanceShot).map((stop) => stop.hold) : [];

  let turn = null;
  let frame = 0;
  let turnedAt = -Infinity;
  let lastWheelAt = -Infinity;
  let lastDirection = 0;
  let quietest = 0;
  let scrollsNatively = false;

  function pagesOf(section) {
    const navHeight = nav.offsetHeight;
    const reach = window.innerHeight - navHeight - 2 * PAGE_MARGIN_PX;
    if (section.matches('.hero')) return heroPages(section, reach);
    if (section === tour) return heldPages(section, tourHolds);
    if (section.matches('.statement')) return heldPages(section, [[STATEMENT_LIT_BY, 1]]);
    return contentPages(section, navHeight, reach);
  }

  function pages() {
    const limit = document.documentElement.scrollHeight - window.innerHeight;
    return sections.flatMap(pagesOf).map((page) => ({
      start: clamp(page.start, 0, limit),
      end: clamp(page.end, 0, limit)
    }));
  }

  function inTour(position) {
    const start = tour.offsetTop;
    return position >= start && position <= start + tour.offsetHeight - window.innerHeight;
  }

  function animate(now) {
    if (!turn) return;
    const amount = clamp((now - turn.startedAt) / turn.duration, 0, 1);
    const eased = turn.linear ? amount : easeInOut(amount);
    window.scrollTo({ top: lerp(turn.from, turn.to, eased), behavior: 'instant' });
    if (amount < 1) frame = requestAnimationFrame(animate);
    else turn = null;
  }

  function cancelTurn() {
    cancelAnimationFrame(frame);
    turn = null;
  }

  function turnPage(direction) {
    const list = pages();
    const down = direction > 0;
    const position = turn ? turn.to : window.scrollY;
    const slack = PAGE_SLACK * window.innerHeight;
    const target = down
      ? list.find((page) => page.start > position + slack)
      : list.filter((page) => page.end < position - slack).at(-1);
    if (!target) return false;

    // Nothing moves across a page's hold, so a turn leaves from its far edge and starts at once.
    // The pixel either side is for scrollY, which comes back snapped to the device's pixels.
    const current = list.find(
      (page) => window.scrollY >= page.start - 1 && window.scrollY <= page.end + 1
    );
    const edge = down ? current?.end : current?.start;
    const from = edge ?? window.scrollY;
    const to = down ? target.start : target.end;
    cancelTurn();
    if (reducedMotion.matches) {
      window.scrollTo({ top: to, behavior: 'instant' });
      return true;
    }
    const screens = Math.abs(to - from) / window.innerHeight;
    turn = {
      from,
      to,
      startedAt: performance.now(),
      duration: clamp(screens * PAGE_TURN_MS.perScreen, PAGE_TURN_MS.min, PAGE_TURN_MS.max),
      // The tour's camera already eases between stops, and easing it twice makes the zoom a jolt.
      linear: inTour(from) && inTour(to)
    };
    frame = requestAnimationFrame(animate);
    return true;
  }

  function detectSwipe(event, size, direction) {
    const settling = event.timeStamp - turnedAt < WHEEL_SETTLE_MS;
    const paused = event.timeStamp - lastWheelAt > WHEEL_GAP_MS;
    // A swipe's momentum only fades, so a delta that grows again is a new swipe.
    const rising = size > 2 * quietest + WHEEL_RISE_PX;
    const starts = !settling && (paused || rising || direction !== lastDirection);
    quietest = starts || settling ? size : Math.min(quietest, size);
    lastWheelAt = event.timeStamp;
    lastDirection = direction;
    return starts;
  }

  function onWheel(event) {
    if (event.ctrlKey || window.visualViewport?.scale > 1) return;
    if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 1 : WHEEL_LINE_PX;
    const size = Math.abs(event.deltaY) * unit;
    const direction = Math.sign(event.deltaY);
    if (size >= WHEEL_NOISE_PX && detectSwipe(event, size, direction)) {
      scrollsNatively = !turnPage(direction);
      if (!scrollsNatively) turnedAt = event.timeStamp;
    }
    if (!scrollsNatively && event.cancelable) event.preventDefault();
  }

  // Browsers make a wheel listener on the window passive unless told otherwise.
  window.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('pointerdown', cancelTurn);
}

function setupCopy() {
  const button = document.querySelector('[data-copy]');
  const command = document.querySelector('[data-command]');
  if (!button || !command) return;
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(command.textContent);
      button.textContent = 'Copied';
    } catch {
      button.textContent = 'Select it';
    }
    window.setTimeout(() => {
      button.textContent = 'Copy';
    }, 1800);
  });
}

function detectPlatform() {
  const source = `${navigator.userAgentData?.platform ?? ''} ${navigator.platform ?? ''} ${navigator.userAgent}`;
  if (/android|iphone|ipad|ipod/i.test(source)) return null;
  if (/mac/i.test(source)) return navigator.maxTouchPoints > 1 ? null : 'mac';
  if (/win/i.test(source)) return 'windows';
  if (/linux|x11/i.test(source)) return 'linux';
  return null;
}

const PLATFORM_NAMES = { mac: 'macOS', windows: 'Windows', linux: 'Linux' };

const ASSET_PATTERNS = {
  mac: [/\.dmg$/i],
  windows: [/-setup\.exe$/i, /\.exe$/i, /\.msi$/i],
  linux: [/\.AppImage$/i, /\.deb$/i]
};

function assetFor(assets, platform) {
  for (const pattern of ASSET_PATTERNS[platform]) {
    const asset = assets.find((candidate) => pattern.test(candidate.name));
    if (asset) return asset;
  }
  return null;
}

async function setupDownloads() {
  const platform = detectPlatform();
  const primary = document.querySelector('[data-download-primary]');
  if (platform && primary) primary.textContent = `Download for ${PLATFORM_NAMES[platform]}`;
  document.querySelector(`[data-platform="${platform}"]`)?.classList.add('is-yours');

  let release;
  try {
    const response = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`);
    if (!response.ok) return;
    release = await response.json();
  } catch {
    return;
  }

  const tag = release.tag_name;
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const versionLabel = document.querySelector('[data-release-version]');
  if (versionLabel) {
    versionLabel.textContent = `Version ${tag.replace(/^v/, '')}, released ${formatDate(release.published_at)}`;
  }
  const meta = document.querySelector('[data-release-meta]');
  if (meta) meta.textContent = `Version ${tag.replace(/^v/, '')}. Open source under the GPL-3.0`;

  for (const card of document.querySelectorAll('[data-platform]')) {
    const asset = assetFor(assets, card.dataset.platform);
    if (!asset) continue;
    card.href = asset.browser_download_url;
    const file = card.querySelector('[data-platform-file]');
    if (file) file.textContent = asset.name;
  }

  const yours = platform ? assetFor(assets, platform) : null;
  if (primary && yours) primary.href = yours.browser_download_url;
}

async function main() {
  setupShots();
  setupTour();
  setupStatement();
  setupHeroWaves();
  setupKeyboard();
  setupPlatter();
  setupTimeline();
  setupEditGrid();
  setupHistory();
  setupRise();
  setupPaging();
  setupCopy();
  window.addEventListener('scroll', scheduleScroll, { passive: true });
  window.addEventListener('resize', scheduleScroll);
  scheduleScroll();
  await setupDownloads();
}

main().catch((error) => console.error(error));
