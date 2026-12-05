# Mix scripts

A mix script describes a mix in beats and compiles to a `.bms` session, which the app opens like a recording and the offline renderer turns into audio.

```bash
yarn mix mixes/june-2026.mix.json
yarn mix mixes/june-2026.mix.json --render ~/Desktop/june-2026.wav
```

The `.bms` is written next to the script. `--render` writes WAV, or FLAC when the name ends in `.flac`.

## Shape

```json
{
  "bpm": 140,
  "mixer": "classic-4band",
  "faderCurve": "exponential",
  "endBeat": 512,
  "tracks": {
    "etereo": { "path": "/Users/me/Music/Etereo.mp3" },
    "timballe": { "path": "/Users/me/Music/Timballe.mp3", "beatOffsetSec": 0.137 }
  },
  "moves": [
    { "beat": 0, "do": "play", "deck": "A", "track": "etereo" },
    { "beat": 96, "do": "set", "deck": "B", "param": "eq/low", "value": -26 },
    { "beat": 128, "do": "play", "deck": "B", "track": "timballe", "fromBeat": 0 },
    { "beat": 128, "do": "ramp", "deck": "B", "param": "fader/gain", "to": 1, "beats": 32 }
  ]
}
```

- `bpm` is the tempo every deck plays at. A beat in `moves` is one beat at this tempo, counted from the start of the mix.
- `mixer` and `faderCurve` are the names the session format uses.
- `endBeat` is where the session stops.
- `seed` picks every random choice, so a script compiles to the same session each time. Change it for another take of the same mix.
- `chopChance` (0 to 1, default 0) is the chance that a 32-beat phrase a track plays on its own loses its bass for its last bar, back on the next downbeat.
- A `beat`, and `endBeat`, is either a number or `{ "track": "etereo", "beatsLeft": 256 }`: the last whole bar of that track with at least 256 beats still to play after it, counted from its first beat to its last sample. Placing a transition against the outgoing track's end lets every track play out whatever its length. The track has to be played exactly once. `{ "track": "etereo", "beat": 64 }` is that track's own beat 64.
- A track's BPM and its first beat come from the grid the app saved for that file, corrections in the Edit view included. The app mirrors its grids to `grids.json` in its data folder, and a track the app has never analysed falls back to the same analysis it runs on import. `bpm` and `beatOffsetSec` in the script override both. Unless the script gives both, the grid is then fitted to the track's kicks: the BPM to within a few thousandths and the first beat onto the kick nearest it. The compiler prints where each grid came from.

## Moves

| `do`         | fields                                                                | what it writes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------ | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `play`       | `deck`, `track`, `fromBeat` (default 0)                               | loads the track if the deck holds another, sets the rate that brings it to `bpm`, and plays from its beat `fromBeat`, counted from its grid                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `stop`       | `deck`                                                                | stops the deck                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `set`        | `deck` (omit for master), `param`, `value`                            | one `set_param`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `ramp`       | `deck` (omit for master), `param`, `to`, `beats`                      | a `set_param` every 20 ms, a straight line from the value before to `to`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `assign`     | `deck`, `side` (`a`, `b` or `thru`)                                   | puts the channel on a crossfader side                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `transition` | `from`, `to`, `deck`, `style`, `filter` (default 0.5), `overlapBeats` | starts `to` on `deck` while `from` still has its overlap to play: the largest power of two from 128 that lands in the last third of `from`. The bass swaps halfway through the overlap. With `style` `fade`, `to` enters at fader 0 with its bass cut and its filter at `filter`, fades in over 32 beats and opens the filter over 64, and `from` filters out over its last 64 beats, fades over its last 32 and stops on its last bar. With `cut`, `to` enters at full volume with its bass cut, and `from` drops out 32 beats before its end. Without `style`, the seed picks one |
| `outro`      | `track`, `filter` (default 0.6)                                       | the same exit, for the last track                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

`param` is a `slot/param` address from [bms-format.md](bms-format.md#mixer-parameters), and `value` and `to` are in that table's units. Moves at the same beat apply in the order they are written, so a `set` written before a `play` is in place when the track starts.

## What compiling refuses

- A field the format does not have, a deck that is not A to D, a mixer this build does not have.
- An address the mixer does not have, or a value outside its range. The error lists the addresses there are.
- Playing a deck that is already playing, stopping one that is not.
- A deck that would run out of track before it is stopped or the mix ends.
- A `set` or `ramp` on an address while another ramp on it is still running.
- A move or a ramp past `endBeat`.
- A `beatsLeft` naming a track that is never played, played twice, or that starts later than that many beats before its end.

The compiled session is then read back with the parser the app opens sessions with, and refused if any event would not replay.
