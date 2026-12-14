// "tavaszi szel": an electronic arrangement of the Hungarian folk song "Tavaszi szél vizet áraszt"
// (traditional, collected 1930), D minor, 96 frames per bar (~125 BPM), 96 bars = 3:04.
// The song was typed into the studio with kit instruments; this is the same song as data, used to
// check it (bars, tracks, loops), to produce the typing plan, and to write songs/tavaszi-szel.nt2
// once the editor's copy matches.
//   node scripts/make-tavaszi.ts            checks only
//   node scripts/make-tavaszi.ts --plan     also writes public/_tmp.json (instruments, patterns, tracks)
//   node scripts/make-tavaszi.ts --hash     prints the chunk hashes of the song file in base64
//   node scripts/make-tavaszi.ts --write    writes songs/tavaszi-szel.nt2
import { readFileSync, writeFileSync } from 'node:fs';
import { saveSongFile } from '../src/core/songfile.ts';
import {
  type Row, newSong, KEYON, KEYOFF, packedPatternSize, patternDuration, trackProblem, songTrackBytes, MAX_PATTLEN,
} from '../src/core/song.ts';
import { parseKit, addKitInstrument } from '../src/core/kit.ts';
import { buildEditorSid, EDIT_PLAYER } from '../src/core/packer.ts';
import { CPU6502 } from '../src/core/cpu6502.ts';

// --arp builds the second version, "tavaszi-szel-arp": the same song with more arpeggio detail
// (sixteenth-note broken chords, arpeggio tails on the tune's long notes, octave-bouncing chords).
const ARP = process.argv.includes('--arp');
const NAME = ARP ? 'tavaszi-szel-arp' : 'tavaszi-szel', BAR = 96, BARS = 96;

// Instruments, in the order they are added (command 01, 02, ...)
const KIT: [string, string][] = [
  ['Spider_Jerusalem', 'Kick2'],   // 01 kick
  ['Spider_Jerusalem', 'Snare2'],  // 02 snare
  ['Spider_Jerusalem', 'HiHat2'],  // 03 hat
  ['Avory_Sarah_Jane', 'BassPulw1'], // 04 bass
  ['Avory_Sarah_Jane', 'KBPulw1'], // 05 kick + bass
  ['Avory_Sarah_Jane', 'BassTri1'], // 06 soft bass
  ['Cadaver', 'ArpMin2'],          // 07 pulse chord, minor
  ['Cadaver', 'ArpMaj4'],          // 08 pulse chord, major
  ['Cadaver', 'ArpMin1'],          // 09 saw chord, minor
  ['Cadaver', 'ArpMaj2'],          // 0A saw chord, major
  ['Avory_Sarah_Jane', 'PadTriv1'], // 0B pad
  ['MAT64', 'LeadTriv4'],          // 0C flute lead
  ['Avory_Sarah_Jane', 'LdPulvw3'], // 0D pulse lead, vibrato
  ['Barney_Gumble', 'LeadSawv'],   // 0E saw lead
  ['MAT64', 'PkPulw1'],            // 0F pluck
  ['Cadaver', 'ArpOct1'],          // 10 octave lead
  ['Avory_Sarah_Jane', 'LeadPulw2'], // 11 PWM lead
];

type R = [number | 'on' | 'off', string?, number?];
const D = 26, C = 24, F = 17, G = 19, A = 21, Bb = 22; // bass roots
const x = 36; // note under a fixed-pitch drum

// Channel 1 bars
const long = (n: number): R[] => [[n, '06', 48], ['on']];
const beat8 = (r: number, fill = false): R[] => [[r, '05', 12], [r + 12, '04'], [x, '02'], [r + 12, '04'], [r, '05'], [r, '04'], [x, '02'],
  fill ? [x, '02'] : [r + 12, '04']];
const beat16 = (r: number, fill = false): R[] => [
  [r, '05', 6], [r + 12, '04'], [x, '03'], [r + 12, '04'], [x, '02'], [r, '04'], [x, '03'], [r + 12, '04'],
  [r, '05'], [r + 12, '04'], [x, '03'], [r, '04'],
  ...(fill ? [[x, '02'], [x], [x], [x]] as R[] : [[x, '02'], [r + 7, '04'], [x, '03'], [r + 12, '04']] as R[])];
// Channel 3 bars
const pluck = (n: number[]): R[] => n.map((v, i) => (i ? [v] : [v, '0F', 12]) as R);
const stab = (n: number, cmd: string): R[] => [[n, cmd, 36], [n], [n, '', 24]];
const off8 = (n: number, cmd: string): R[] => [['off', '', 12], [n, cmd], ['off'], [n], ['off'], [n], ['off'], [n]];
const held = (n: number, cmd: string): R[] => [[n, cmd, 48], ['on']];
const rest = (bars: number): R[] => Array.from({ length: bars * 2 }, (_, i) => (i ? ['off'] : ['off', '', 48]) as R);

const PL = {
  Dm: [50, 57, 53, 57, 62, 57, 53, 57], C: [48, 55, 52, 55, 60, 55, 52, 55], F: [41, 48, 45, 48, 53, 48, 45, 48],
  Gm: [43, 50, 46, 50, 55, 50, 46, 50], Bb: [46, 53, 50, 53, 58, 53, 50, 53], A: [45, 52, 49, 52, 57, 52, 49, 52],
  A2: [45, 49, 52, 57, 61, 64, 57, 61],
};
const theme1 = (cmd: string): R[] => [[53, cmd, 24], [55], [57, '', 12], [57, '', 36]];

const P: Record<number, R[]> = {
  // --- channel 1: bass and drums, four bars each -----------------------------------------
  0x01: [...long(38), ...long(36), ...long(38), ...long(41)],                    // soft bass  Dm C Dm F
  0x02: [...long(38), ...long(43), ...long(36), ...long(38)],                    // soft bass  Dm Gm C Dm
  0x03: [...beat8(D), ...beat8(C), ...beat8(D), ...beat8(F)],                    // eighth beat
  0x04: [...beat8(D), ...beat8(G), ...beat8(C), ...beat8(D, true)],
  0x05: [...beat16(D), ...beat16(C), ...beat16(D), ...beat16(F)],                // sixteenth beat
  0x06: [...beat16(D), ...beat16(G), ...beat16(C), ...beat16(D, true)],
  0x07: [[D, '05', 24], [D], [D], [D], [C], [C], [C], [C],                        // build: quarters, eighths, with snares
    [D, '', 12], [D], [D], [D], [D], [D], [D], [D], [F, '05'], [x, '02'], [F, '05'], [x, '02'], [F, '05'], [x, '02'], [F, '05'], [x, '02']],
  0x08: [[Bb, '05', 12], [x, '02'], [Bb, '05'], [x, '02'], [Bb, '05'], [x, '02'], [Bb, '05'], [x, '02'],
    [C, '05'], [x, '02'], [C, '05'], [x, '02'], [C, '05'], [x, '02'], [C, '05'], [x, '02'],
    [A, '05', 6], [x, '02'], [x], [x], [A, '05'], [x, '02'], [x], [x], [A, '05'], [x, '02'], [x], [x], [A, '05'], [x, '02'], [x], [x],
    [x, '02'], [x], [x], [x], [x], [x], [x], [x], [x], [x], [x], [x], [x], [x], [x], [x]],
  0x09: [...beat8(Bb), ...beat8(C), ...beat8(D), ...beat8(F)],                   // eighth beat, new chords
  0x0a: [...beat8(Bb), ...beat8(G), ...beat8(A), ...beat8(D, true)],
  // --- channel 3: chords -----------------------------------------------------------------
  0x0b: [...pluck(PL.Dm), ...pluck(PL.C), ...pluck(PL.Dm), ...pluck(PL.F)],
  0x0c: [...pluck(PL.Dm), ...pluck(PL.Gm), ...pluck(PL.C), ...pluck(PL.Dm)],
  0x0d: [...stab(50, '07'), ...stab(60, '08'), ...stab(50, '07'), ...stab(53, '08')],
  0x0e: [...stab(50, '07'), ...stab(55, '07'), ...stab(60, '08'), ...stab(50, '07')],
  0x0f: [...off8(50, '09'), ...off8(48, '0A'), ...off8(50, '09'), ...off8(53, '0A')],
  0x10: [...off8(50, '09'), ...off8(43, '09'), ...off8(48, '0A'), ...off8(50, '09')],
  0x11: [...held(57, '0B'), ...held(55, '0B'), ...held(57, '0B'), ...held(60, '0B')],
  0x12: [...held(57, '0B'), ...held(58, '0B'), ...held(55, '0B'), ...held(57, '0B')],
  0x13: [...pluck(PL.Bb), ...pluck(PL.C), ...pluck(PL.A), ...pluck(PL.A2)],
  0x14: [...stab(58, '08'), ...stab(60, '08'), ...stab(50, '07'), ...stab(53, '08')],
  0x15: [...stab(58, '08'), ...stab(55, '07'), ...stab(57, '08'), ...stab(50, '07')],
  // --- channel 2: melody -----------------------------------------------------------------
  // intro: two fragments of the tune, an octave up
  0x16: [...rest(2), [65, '0C', 24], [67], [69, '', 12], [69, '', 36], ...rest(3),
    [69, '0C', 12], [69, '', 36], [67, '', 24], [67, '', 12], [69], [65, '', 48], [60]],
  // the tune: its first bar once per lead instrument, then bars 2-8 which keep that instrument
  0x17: theme1('0C'), 0x18: theme1('0D'), 0x19: theme1('0E'), 0x1a: theme1('10'), 0x1b: theme1('04'),
  0x1c: [[55, '', 24], [55, '', 12], [57], [53, '', 24], [55],
    [57, '', 12], [57, '', 36], [55, '', 24], [55, '', 12], [57],
    [53, '', 48], [48],
    [53, '', 24], [55], [57, '', 12], [57, '', 36],
    [55, '', 24], [55, '', 12], [57], [53], [52], [50, '', 24],
    [55, '', 12], [55, '', 24], [57, '', 12], [53, '', 24], [52],
    [50, '', 48], [50]],
  // variation 1: the tune broken into eighths
  0x1d: [[53, '11', 12], [52], [55], [53], [57], [62], [57, '', 24],
    [55, '', 12], [52], [55], [57], [53], [52], [55], [60],
    [57], [62], [57], [53], [55], [57], [55], [57],
    [53], [57], [60], [57], [53], [48], [48, '', 24],
    [53, '', 12], [55], [57], [62], [65], [64], [62], [57],
    [55], [58], [55], [57], [53], [52], [50, '', 24],
    [55, '', 12], [60], [55], [57], [53], [55], [52], [48],
    [50], [53], [57], [62], [50, '', 48]],
  // breakdown: the first half of the tune at half speed
  0x1e: [[53, '0B', 48], [55], [57, '', 24], [57, '', 48], ['on', '', 24],
    [55, '', 48], [55, '', 24], [57], [53, '', 48], [55],
    [57, '', 24], [57, '', 48], ['on', '', 24], [55, '', 48], [55, '', 24], [57],
    [53, '', 48], ['on'], [48], ['on']],
  // build-up: the opening motif climbing
  0x1f: [[53, '0E', 24], [55], [57, '', 12], [57, '', 36], [55, '', 24], [55, '', 12], [57], [53, '', 24], [55],
    [57], [60], [62, '', 12], [62, '', 36], [60, '', 24], [60, '', 12], [62], [57, '', 24], [60],
    [62], [64], [65, '', 12], [65, '', 36], [64, '', 24], [64, '', 12], [65], [62, '', 24], [64],
    [64], [67], [69, '', 48], ['on'], ['off']],
  // variation 2: the tune inside a plucked sequence
  0x20: [[53, '0F', 12], [45], [55], [45], [57], [45], [57], [50],
    [55], [43], [55], [57], [53], [43], [55], [48],
    [57], [57], [50], [45], [55], [45], [55], [57],
    [53], [48], [45], [48], [48], [45], [41], [45],
    [53], [45], [55], [45], [57], [45], [57], [50],
    [55], [43], [55], [57], [53], [52], [50], [43],
    [55], [55], [48], [57], [53], [48], [52], [48],
    [50], [45], [50], [53], [50], [45], [50], [62]],
  // drums alone, for the section where the bass has the tune
  0x21: [...[0, 1, 2].flatMap(() => [[x, '01', 12], [x, '03'], [x, '02'], [x, '03'], [x, '01'], [x], [x, '02'], [x, '03']] as R[]),
    [x, '01', 12], [x, '03'], [x, '02'], [x, '03'], [x, '01'], [x, '02'], [x], [x]],
  // outro: the last line of the tune, then the final note
  0x22: [...rest(2), [67, '0C', 12], [67, '', 24], [69, '', 12], [65, '', 24], [64], [62, '', 48], [62], ...rest(2),
    [62, '0C', 48], ['on'], ['on'], ['off']],
  // breakdown backing: two bars per chord (Dm C Dm F)
  0x23: [38, 36, 38, 41].flatMap(n => [[n, '06', 48], ['on'], ['on'], ['on']] as R[]),
  0x24: ([[50, '07'], [60, '08'], [50, '07'], [53, '08']] as [number, string][]).flatMap(([n, c]) => [[n, c, 48], ['on'], ['on'], ['on']] as R[]),
};

// --- the arpeggio version: changed and added patterns ------------------------------------
// A chord as a ladder of seven notes; the sixteenths run up it and back down.
const LAD = {
  Dm: [38, 41, 45, 50, 53, 57, 62], C: [36, 40, 43, 48, 52, 55, 60], F: [36, 41, 45, 48, 53, 57, 60],
  Gm: [38, 43, 46, 50, 55, 58, 62], Bb: [34, 38, 41, 46, 50, 53, 58], A: [33, 37, 40, 45, 49, 52, 57],
};
const run = (l: number[]): R[] => [0, 1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1, 0, 1, 2, 3].map((s, i) => (i ? [l[s]] : [l[0], '0F', 6]) as R);
const bounce = (lo: number, cmd: string): R[] => [[lo, cmd, 12], [lo], [lo + 12], [lo], [lo], [lo + 12], [lo], [lo + 12]];
const P_ARP: Record<number, R[]> = {
  // build-up chords in sixteenths, the last bar climbing
  0x2a: [...run(LAD.Bb), ...run(LAD.C), ...run(LAD.A),
    ...[33, 37, 40, 45, 49, 52, 57, 61, 64, 61, 57, 52, 49, 52, 57, 61].map((v, i) => (i ? [v] : [v, '0F', 6]) as R)],
  // variation 2: every note of the plucked sequence bounces to the octave below
  0x2b: P[0x20].flatMap(([n, c], i) => [i ? [n, c] : [n, c, 6], [(n as number) - 12]] as R[]),
  // sixteenth-note broken chords (Dm C Dm F / Dm Gm C Dm)
  0x25: [...run(LAD.Dm), ...run(LAD.C), ...run(LAD.Dm), ...run(LAD.F)],
  0x26: [...run(LAD.Dm), ...run(LAD.Gm), ...run(LAD.C), ...run(LAD.Dm)],
  // pulse chords bouncing between two octaves, accents 3-3-2
  0x27: [...bounce(50, '07'), ...bounce(48, '08'), ...bounce(50, '07'), ...bounce(53, '08')],
  0x28: [...bounce(50, '07'), ...bounce(43, '07'), ...bounce(48, '08'), ...bounce(50, '07')],
  // bars 2-8 of the tune with arpeggio tails on the long notes
  0x29: [[55, '', 24], [55, '', 12], [57], [53, '', 24], [55],
    [57, '', 12], [57, '', 36], [55, '', 24], [55, '', 12], [57],
    [53, '', 24], [57, '', 6], [60], [57], [53], [48, '', 24], [45, '', 6], [48], [53], [57],
    [53, '', 24], [55], [57, '', 12], [57, '', 36],
    [55, '', 24], [55, '', 12], [57], [53], [52], [50, '', 24],
    [55, '', 12], [55, '', 24], [57, '', 12], [53, '', 24], [52],
    [50, '', 24], [45, '', 6], [50], [53], [57], [50, '', 48]],
};
const TRACKS_ARP = [
  'C0 01 02  01 02  03 04  03 04  23  07 08  05 06  05 06  A8 1B 1C C0  09 0A      05 06  01 02  00 00',
  'C0 16     CC 17 29  C0 18 29  1D  1E  1F  1A 29  2B  21 21  CC 17 29  19 29  C0 22  00 00',
  'C0 0B 0C  25 26  0F 10  0D 0E  24  25 2A  27 28  0F 10  11 12        14 15      27 28  25 26  00 00',
];
if (ARP) Object.assign(P, P_ARP);

const TRACKS = ARP ? TRACKS_ARP : [
  //  intro theme  beat   var1   brk build  big    var2   bass tune    new chords final  outro
  'C0 01 02  01 02  03 04  03 04  23  07 08  05 06  05 06  A8 1B 1C C0  09 0A      05 06  01 02  00 00',
  'C0 16     CC 17 1C  C0 18 1C  1D  1E  1F  1A 1C  20  21 21  CC 17 1C  19 1C  C0 22  00 00',
  'C0 0B 0C  0B 0C  0F 10  0D 0E  24  0B 13  0D 0E  0F 10  11 12        14 15      0D 0E  0B 0C  00 00',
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
  if (packedPatternSize(p) > MAX_PATTLEN) fail(`pattern ${i + 1} too big`);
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
if (songTrackBytes(song.tracks[0]) > 256) fail('tracks too long');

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
    changed: Object.keys(P_ARP).map(Number),
    patterns: Object.entries(P).map(([n, list]) => ({ n: Number(n), rows: rows(list).map(r => [r.note, r.cmd, r.dur]) })),
    tracks: TRACKS.map(hex),
  }));
  console.log('plan written to public/_tmp.json');
}
if (process.argv.includes('--hash')) console.log(JSON.stringify({ len: b64.length, hashes: chunkHashes(b64) }));
if (process.argv.includes('--write') && ok) { writeFileSync(`songs/${NAME}.nt2`, file); console.log(`wrote songs/${NAME}.nt2`); }
process.exit(ok ? 0 : 1);
