// Heroic Union in the real core (custom build, 2026-12-05): Jaden Yuki's relic lets any Elemental HEROs be the Fusion
// Materials of an Elemental HERO Fusion Monster. Elemental HERO Flame Wingman needs Avian + Burstinatrix; with only Avian and
// Sparkman on the field, Polymerization must do nothing without the relic and Fusion Summon it with the relic.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const { MobileDuel, M, R, I, L } = await import('./web/duel.js');
const root = fileURLToPath(new URL('../', import.meta.url));
const json = p => JSON.parse(fs.readFileSync(root + p, 'utf8').replace(/^﻿/, ''));
const meta = json('android/web/content.json'), data = json('android/web/engine-data.json'), scripts = json('android/web/scripts.json');
const id = n => { const c = meta.cards.find(c => c.name === n); assert(c, n); return c.id; };
const python = fs.existsSync(root + 'python/python.exe') ? root + 'python/python.exe' : 'python';
const lua = artifacts => execFileSync(python, ['-B', '-c',
  "import sys,json;sys.path.insert(0,'.');import passives;print(passives.script(json.loads(sys.argv[1]),telemetry=False))",
  JSON.stringify({ curses: [], artifacts, challenge_level: 0, character: 0 })], { cwd: root, encoding: 'utf8', env: { ...process.env, PYTHONUTF8: '1' } });

const AVIAN = id('Elemental HERO Avian'), SPARK = id('Elemental HERO Sparkman'), CLAY = id('Elemental HERO Clayman');
const POLY = id('Polymerization'), FLAME = id('Elemental HERO Flame Wingman'), THUNDER = id('Elemental HERO Thunder Giant');
const DRAGUN = id('King Dragun'), LORD = id('Lord of D.');

async function run(artifacts, mats, target, poly = POLY) {
  const e = await new MobileDuel([...meta.cards, ...meta.tokenCards]).init([data, scripts]);
  const place = mats.map(c => `Duel.MoveToField(Duel.CreateToken(0,${c}),0,0,LOCATION_MZONE,POS_FACEUP_ATTACK,true)`).join(' ');
  const setup = `do local e=Effect.GlobalEffect() e:SetType(EFFECT_TYPE_FIELD|EFFECT_TYPE_CONTINUOUS) e:SetCode(EVENT_PHASE_START|PHASE_DRAW)
 e:SetOperation(function(e) e:Reset() ${place} Duel.SendtoHand(Duel.CreateToken(0,${poly}),0,REASON_RULE) end) Duel.RegisterEffect(e,0) end`;
  e.start(Array(40).fill(id('Waboku')), Array(40).fill(id('Waboku')), 8000, 8000, 5, 3, [target], [], lua(artifacts) + '\n' + setup);
  let tried = false;
  for (let i = 0; i < 600 && e.turn <= 1 && e.pending && !e.finished; i++) {
    const m = e.pending;
    if (m.type === M.SELECT_IDLECMD && m.player === 0) {
      const k = m.activates?.findIndex(c => c.code === poly) ?? -1;
      if (k >= 0 && !tried) { tried = true; e.respond({ type: R.SELECT_IDLECMD, action: I.SELECT_ACTIVATE, index: k }); continue; }
      e.respond({ type: R.SELECT_IDLECMD, action: I.TO_EP, index: null });
    } else e.respond(e.auto());
  }
  const field = e.query(0, L.MZONE).filter(Boolean).map(c => c.code);
  const errors = e.errors || [];
  e.destroy();
  return { field, tried, errors };
}

// Without the relic Flame Wingman cannot be made from Avian + Sparkman.
let r = await run([], [AVIAN, SPARK], FLAME);
assert.deepEqual(r.errors, [], 'no script errors without the relic');
assert(!r.field.includes(FLAME), 'no relic: Avian + Sparkman is not a Flame Wingman recipe');

// With the relic it can, and the HERO materials leave the field.
r = await run(['heroic_union'], [AVIAN, SPARK], FLAME);
assert.deepEqual(r.errors, [], 'no script errors with the relic');
assert(r.tried, 'Polymerization is offered with the relic');
assert(r.field.includes(FLAME) && !r.field.includes(AVIAN) && !r.field.includes(SPARK), 'Flame Wingman is Fusion Summoned from Avian + Sparkman: ' + r.field);

// A different HERO pair makes a different HERO Fusion; the monster's own recipe (Sparkman + Clayman) still works too.
r = await run(['heroic_union'], [AVIAN, CLAY], THUNDER);
assert(r.field.includes(THUNDER), 'Thunder Giant from Avian + Clayman: ' + r.field);
r = await run(['heroic_union'], [SPARK, CLAY], THUNDER);
assert(r.field.includes(THUNDER), 'Thunder Giant from its own recipe: ' + r.field);

// Non-HERO Fusion Monsters are untouched, and a non-HERO monster is never accepted as a HERO material.
r = await run(['heroic_union'], [AVIAN, LORD], FLAME);
assert(!r.field.includes(FLAME), 'Avian + Lord of D. is not an any-HERO combination');
r = await run(['heroic_union'], [LORD, id('Elemental HERO Burstinatrix')], DRAGUN);
assert(!r.field.includes(DRAGUN), 'King Dragun keeps its own recipe');
console.log('PASS Heroic Union: any Elemental HEROs fuse into HERO Fusion Monsters; other recipes are untouched');
process.exit(0);
