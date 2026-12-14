// "tavaszi-szel-techno": an industrial techno version of the Hungarian folk song "Tavaszi szél vizet
// áraszt" (traditional). D minor, 80 frames per bar (5 per sixteenth, 150 BPM), 112 bars = 2:59.
// Channel 1 drums, channel 2 filtered acid bass (its filter program routes channel 2), channel 3
// leads, stabs and effects. The tune is played at half speed (16 bars) in the main sections.
//   node scripts/make-tavaszi-techno.ts            checks only
//   node scripts/make-tavaszi-techno.ts --plan     also writes public/_tmp.json (instruments, patterns, tracks)
//   node scripts/make-tavaszi-techno.ts --hash     prints the chunk hashes of the song file in base64
//   node scripts/make-tavaszi-techno.ts --write    writes songs/tavaszi-szel-techno.nt2
import { readFileSync, writeFileSync } from 'node:fs';
import { saveSongFile } from '../src/core/songfile.ts';
import {
  type Row, newSong, KEYON, KEYOFF, packedPatternSize, patternDuration, trackProblem, songTrackBytes, MAX_PATTLEN,
} from '../src/core/song.ts';
import { parseKit, addKitInstrument } from '../src/core/kit.ts';
import { buildEditorSid, EDIT_PLAYER } from '../src/core/packer.ts';
import { CPU6502 } from '../src/core/cpu6502.ts';
import { notesOutsideTable } from '../src/core/export4k.ts';

const NAME = 'tavaszi-szel-techno', BAR = 80, BARS = 112;

const KIT: [string, string][] = [
  ['Barney_Gumble', 'Kick1'],      // 01 distorted kick
  ['Holt_Hein', 'Snare1'],         // 02 crunchy snare
  ['Spider_Jerusalem', 'HiHat1'],  // 03 closed hat
  ['Morton_Adam', 'OpenHat'],      // 04 open hat
  ['NecroPolo', 'Snare5'],         // 05 metal clank
  ['Holt_Hein', 'LeadTSP'],        // 06 glitch hit
  ['Heinmueck', 'BassSawf'],       // 07 acid bass, filter sweep on channel 2
  ['Widding_Roy_Johan', 'Tom1'],   // 08 falling tom
  ['Aomeba', 'LeadTri1'],          // 09 laser zap (ring-modulated, sliding up)
  ['Barney_Gumble', 'LeadTP'],     // 0A "pew" lead, falls into each note
  ['Cadaver', 'Arp5th15'],         // 0B metal stab (hard-synced fifths)
  ['Cadaver', 'Noise'],            // 0C noise riser (8 second attack)
  ['MAT64', 'LdSawvw1'],           // 0D decaying saw lead
  ['NecroPolo', 'LdPulvw2'],       // 0E scream lead (sync + ring, wide vibrato)
  ['Cadaver', 'LeadSawv8'],        // 0F first main lead (no longer used)
  ['Cadaver', 'LdPulvw20'],        // 10 main lead: low pulse, wide pulse width sweep, synced stutter attack, vibrato
];
const KICK = '01', SNARE = '02', HAT = '03', OPEN = '04', CLANK = '05', GLITCH = '06', BASS = '07', TOM = '08',
  ZAP = '09', PEW = '0A', STAB = '0B', RISER = '0C', SAWPLUCK = '0D', SCREAM = '0E', LEAD = '10';

// A row with everything spelled out; norm() removes what the player would carry over anyway.
type X = [number | 'on' | 'off', string | undefined, number];
type R = [number | 'on' | 'off', string?, number?];
const norm = (list: X[]): R[] => {
  let cmd: string | undefined, dur = 0;
  return list.map(([n, c, d]) => {
    const r: R = [n, typeof n === 'number' && c && c !== cmd ? c : '', d !== dur ? d : 0];
    if (typeof n === 'number' && c) cmd = c;
    dur = d;
    return r;
  });
};
const S = 5; // frames per sixteenth
const g = 43; // note under the drums (the glitch hit follows the note)

// Drums from a 16-step string per bar: a letter is a hit, a dot lengthens the hit before it.
const DRUM: Record<string, string> = { K: KICK, S: SNARE, h: HAT, O: OPEN, C: CLANK, G: GLITCH, T: TOM };
const drums = (...bars: string[]): X[] => bars.flatMap(bar => {
  if (bar.length !== 16) throw new Error(`drum bar "${bar}" is not 16 steps`);
  return [...bar.matchAll(/[A-Za-z]\.*/g)].map(m => [g, DRUM[m[0][0]], m[0].length * S] as X);
});
// Bass from a 16-step string: d = low D, D = D an octave up, dot = rest
const bass = (...bars: string[]): X[] => bars.flatMap(bar => [...bar].map(ch => (ch === '.' ? ['off', undefined, S] : [ch === 'd' ? 14 : 26, BASS, S]) as X));

// The tune: [note, length in sixteenths], eight bars
const F = 53, G = 55, A = 57, C = 48, E = 52, D = 50;
const TUNE: [number, number][][] = [
  [[F, 4], [G, 4], [A, 2], [A, 6]],
  [[G, 4], [G, 2], [A, 2], [F, 4], [G, 4]],
  [[A, 2], [A, 6], [G, 4], [G, 2], [A, 2]],
  [[F, 8], [C, 8]],
  [[F, 4], [G, 4], [A, 2], [A, 6]],
  [[G, 4], [G, 2], [A, 2], [F, 2], [E, 2], [D, 4]],
  [[G, 2], [G, 4], [A, 2], [F, 4], [E, 4]],
  [[D, 8], [D, 8]],
];
/** Bars of the tune as rows: `unit` frames per sixteenth, long notes held with key-on rows. */
const line = (bars: number[], unit: number, cmd: string | undefined, shift = 0): X[] => bars.flatMap(b => TUNE[b].flatMap(([n, len]) => {
  const total = len * unit, rows: X[] = [];
  for (let left = total, first = true; left > 0; first = false) {
    const d = left > 60 ? 40 : left;
    rows.push([first ? n + shift : 'on', cmd, d]);
    left -= d;
  }
  return rows;
}));
/** Bars of the tune with every note repeated in sixteenths. */
const stutter = (bars: number[], cmd: string, shift: number): X[] => bars.flatMap(b => TUNE[b].flatMap(([n, len]) =>
  Array.from({ length: len }, () => [n + shift, cmd, S] as X)));
const stabBar = (n: number): X[] => [['off', undefined, 10], [n, STAB, 10], ['off', undefined, 10], [n, STAB, 10], ['off', undefined, 5], [n, STAB, 5],
  [n, STAB, 10], ['off', undefined, 10], [n, STAB, 10]];
// The zap's wavetable adds 53 semitones to the note, so its notes are written two octaves down
// (33-50 semitones above C-1 would end up past B-7, the top of the frequency table)
const zaps = (notes: number[], d: number): X[] => notes.map(n => [n - 24, ZAP, d] as X);
const off = (d: number, times = 1): X[] => Array.from({ length: times }, () => ['off', undefined, d] as X);
const hold = (n: number, cmd: string, d: number, times: number): X[] => Array.from({ length: times }, (_, i) => [i ? 'on' : n, cmd, d] as X);

const PX: Record<number, X[]> = {
  // --- channel 1: drums, two bars each ----------------------------------------------------
  0x01: drums('K...K...K...K...', 'K...K...K...K...'),                      // kick alone
  0x02: drums('K.O.K.O.K.O.K.O.', 'K.O.K.O.K.O.K.Oh'),                      // kick and open hat
  0x03: drums('K.O.KSO.K.O.KSOh', 'K.O.KSOCK.OCKSOh'),                      // main groove
  0x04: drums('K.O.KSO.K.O.KSOh', 'K.O.KSO.KSKSSSSS'),                      // groove, snare fill
  0x05: drums('K.O.KSO.K.O.KSOh', 'K.O.KSO.T.T.TTSS'),                      // groove, tom fill
  0x06: drums('h.h.h.G.h.h.hhC.', 'h.h.h.G.h.G.hCG.'),                      // breakdown: hats, glitches
  0x07: drums('K...K...K...K...', 'K.K.K.K.K.K.K.K.'),                      // build
  0x08: drums('KSKSKSKSKSKSKSKS', 'SSSSSSSSSSSSTTTT'),                      // build: roll
  0x09: drums('K.OCKSG.K.OCKSGh', 'KCO.KSGGK.TCKSGh'),                      // wild groove
  0x0a: drums('K...K...K...K...', 'K.......G.......'),                      // last two bars
  // --- channel 2: acid bass (written on D, moved with transposes) --------------------------
  0x0b: off(40, 4),                                                         // two bars of silence
  0x0c: Array.from({ length: 16 }, () => [26, BASS, 10] as X),              // eighths, two bars
  0x0d: hold(26, BASS, 40, 4),                                              // one long note, two bars
  0x0e: bass('ddDdddDdddDdDdDD', 'ddDdddDddDdDdDDD'),                       // sixteenths, two bars
  0x0f: bass('.ddd.ddD.dDd.DdD'),                                           // off the kick, one bar
  0x10: line([0, 1, 2, 3, 4, 5, 6, 7], S, BASS, -24),                        // the tune on the bass
  // --- channel 3: effects, leads, stabs -----------------------------------------------------
  0x11: [[g, GLITCH, 40], ...off(40, 2), [g, GLITCH, 20], [g, GLITCH, 20], [g, GLITCH, 40], ...off(40), ...off(20), [g, GLITCH, 20],
    [g, GLITCH, 10], [g, GLITCH, 10], [g, GLITCH, 10], [g, GLITCH, 10]],                                // glitch hits, four bars
  0x12: hold(60, RISER, 40, 8),                                             // noise riser, four bars
  // the tune at half speed: its first bar (two bars here) once per lead, then the rest without a command
  0x13: line([0], 10, LEAD), 0x14: line([0], 10, SCREAM), 0x15: line([0], 10, SAWPLUCK),
  0x16: line([1, 2, 3], 10, undefined),
  0x17: line([4, 5, 6, 7], 10, undefined),
  0x18: stutter([0, 1, 2, 3, 4, 5, 6, 7], PEW, 12),                          // the tune at full speed, stuttered
  0x19: [...zaps([48, 48], 40), ...zaps([53, 53, 53, 53], 20), ...zaps(Array(8).fill(57), 10), ...zaps(Array(16).fill(62), 5)], // build
  0x1a: [...stabBar(50), ...stabBar(48), ...stabBar(50), ...stabBar(53)],   // metal stabs  Dm C Dm F
  0x1b: [...stabBar(50), ...stabBar(43), ...stabBar(48), ...stabBar(50)],   //              Dm Gm C Dm
  // wild section: the scream lead answers with laser zaps
  0x1c: [[53, SCREAM, 20], [55, SCREAM, 20], [57, SCREAM, 10], [57, SCREAM, 30],
    ...zaps([60, 55, 50, 45], 10), ...off(40),
    [55, SCREAM, 20], [55, SCREAM, 10], [57, SCREAM, 10], [53, SCREAM, 20], [55, SCREAM, 20],
    ...zaps([62, 57, 52, 47], 10), [g, GLITCH, 20], [g, GLITCH, 20],
    [57, SCREAM, 10], [57, SCREAM, 30], [55, SCREAM, 20], [55, SCREAM, 10], [57, SCREAM, 10],
    ...zaps([60, 55, 50, 45], 10), ...off(40),
    [53, SCREAM, 40], [48, SCREAM, 40],
    ...zaps(Array.from({ length: 16 }, (_, i) => 45 + i), 5)],
  0x1d: [...hold(50, LEAD, 40, 4), ...off(40, 4)],                          // last note
};
const P: Record<number, R[]> = Object.fromEntries(Object.entries(PX).map(([n, l]) => [n, norm(l)]));

const TRACKS = [
  // intro        tune (16)                riff         breakdown    build        drop (16)                bass tune    wild         final (16)               riff         outro
  'C0 01 01 02 02  03 03 03 04 03 03 03 05  03 03 03 04  06 06 06 06  01 07 07 08  03 03 03 04 03 03 03 05  03 03 03 05  09 09 09 04  03 09 03 04 03 09 03 05  03 03 03 04  02 02 01 0A  00 00',
  'C0 0B 0B 0C 0C  0F 0F BE 0F 0F C0 0F 0F C3 0F 0F C0 0F 0F C5 0F 0F BE 0F 0F C0 0F 0F  0F BE 0F C0 0F C3 0F C0 0F C5 0F BE 0F C0 0F ' +
    ' 0D BE 0D C0 0D C3 0D  C0 0E 0E C3 0E C5 0E  C0 0E BE 0E C0 0E C3 0E C0 0E C5 0E BE 0E C0 0E  10  0F 0F 0F 0F C3 0F 0F C5 0F 0F ' +
    ' C0 0E BE 0E C0 0E C3 0E C0 0E C5 0E BE 0E C0 0E  0F BE 0F C0 0F C3 0F C0 0F C5 0F BE 0F C0 0F  0C 0C 0D 0D  00 00',
  // the main lead plays the tune an octave down (B4)
  'C0 11 12  B4 13 16 17  C0 18  14 16  12 19  15 16 17  1A 1B  1C  B4 13 16 17  C0 18  11 B4 1D  00 00',
];

// --- build ------------------------------------------------------------------------------
const kit = parseKit(readFileSync('public/kit/instruments.json', 'utf8'));
const song = newSong();
let ok = true;
const fail = (m: string) => { console.log('FAIL  ' + m); ok = false; };
for (const [mus, name] of KIT) {
  const ins = kit.musicians.find(m => m.id === mus)?.instruments.filter(i => i.name === name) ?? [];
  if (ins.length !== 1) { fail(`${mus}/${name}: ${ins.length} matches`); continue; }
  const r = addKitInstrument(song, ins[0]);
  if (typeof r === 'string') fail(`${mus}/${name}: ${r}`);
}
const rows = (list: R[]): Row[] => list.map(([n, cmd, dur]) => ({
  note: n === 'on' ? KEYON : n === 'off' ? KEYOFF : n * 2, cmd: cmd ? parseInt(cmd, 16) : 0, dur: dur ?? 0,
}));
const hex = (s: string) => s.trim().split(/\s+/).map(b => parseInt(b, 16));
for (const [n, list] of Object.entries(P)) song.patterns[Number(n) - 1] = rows(list);
song.tracks[0] = TRACKS.map(hex);

// --- checks -----------------------------------------------------------------------------
song.patterns.forEach((p, i) => {
  if (!p.length) return;
  if (!p[0].dur) fail(`pattern ${i + 1} has no duration on its first row`);
  if (p.some(r => r.dur && (r.dur < 3 || r.dur > 65))) fail(`pattern ${i + 1} has a duration out of range`);
  if (packedPatternSize(p) > MAX_PATTLEN) fail(`pattern ${i + 1} too big (${packedPatternSize(p)})`);
  if (patternDuration(p) % BAR) fail(`pattern ${i + 1} is ${patternDuration(p)} frames, not whole bars`);
});
song.tracks[0].forEach((t, c) => {
  const p = trackProblem(t); if (p) fail(`track ${c + 1}: ${p}`);
  let tr = 0, frames = 0;
  for (const b of t.slice(0, -2)) {
    if (b >= 0x80) { tr = b - 0xc0; continue; }
    const pat = song.patterns[b - 1];
    if (!pat.length) fail(`track ${c + 1} uses empty pattern ${b.toString(16)}`);
    frames += patternDuration(pat);
    for (const r of pat) if (r.note >= 0x18 && r.note / 2 + tr < 12) fail(`track ${c + 1} pattern ${b.toString(16)} goes below C-1`);
  }
  if (frames !== BAR * BARS) fail(`track ${c + 1} is ${frames / BAR} bars, not ${BARS}`);
});
if (songTrackBytes(song.tracks[0]) > 256) fail(`tracks too long: ${songTrackBytes(song.tracks[0])}`);

if (notesOutsideTable(song)) fail('a note is outside the frequency table after its transpose and wavetable offset');

const { sid, player } = buildEditorSid(song, '8580');
const mem = new Uint8Array(0x10000);
mem.set(sid.subarray(0x7e), EDIT_PLAYER);
const cpu = new CPU6502(mem);
cpu.a = 0;
cpu.call(EDIT_PLAYER);
const loops: number[][] = [[], [], []];
const prev = [0, 0, 0];
for (let f = 0; f < BAR * BARS * 2 + 200; f++) {
  cpu.call(EDIT_PLAYER + 3);
  [0, 7, 14].forEach((o, c) => { const p = mem[player.symbols.vchnsongpos + o]; if (p < prev[c]) loops[c].push(f); prev[c] = p; });
}
const period = loops.map(l => l[1] - l[0]);
if (period.some(p => p !== BAR * BARS)) fail(`loop lengths ${period} are not ${BAR * BARS}`);

const file = saveSongFile(song);
const b64 = Buffer.from(file).toString('base64');
const chunkHashes = (s: string) => {
  const out: number[] = [];
  for (let i = 0; i < s.length; i += 64) { let h = 0; for (const ch of s.slice(i, i + 64)) h = (h * 31 + ch.charCodeAt(0)) % 65521; out.push(h); }
  return out;
};
const rowCount = Object.values(P).reduce((n, p) => n + p.length, 0);
console.log(`${ok ? 'OK' : 'PROBLEMS'} ${NAME}: ${BARS} bars, ${(BAR * BARS / 50).toFixed(1)} s, ${Object.keys(P).length} patterns, ${rowCount} rows, ` +
  `${songTrackBytes(song.tracks[0])} track bytes, tables ${song.tables.map(t => t.left.length).join('/')}, file ${file.length} bytes`);

if (process.argv.includes('--plan')) {
  writeFileSync('public/_tmp.json', JSON.stringify({
    kit: KIT,
    patterns: Object.entries(P).map(([n, list]) => ({ n: Number(n), rows: rows(list).map(r => [r.note, r.cmd, r.dur]) })),
    tracks: TRACKS.map(hex),
  }));
  console.log('plan written to public/_tmp.json');
}
if (process.argv.includes('--hash')) console.log(JSON.stringify({ len: b64.length, hashes: chunkHashes(b64) }));
if (process.argv.includes('--write') && ok) { writeFileSync(`songs/${NAME}.nt2`, file); console.log(`wrote songs/${NAME}.nt2`); }
process.exit(ok ? 0 : 1);
