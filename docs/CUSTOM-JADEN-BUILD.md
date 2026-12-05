# Custom build: Elemental Energy and Jaden Yuki

Added on 2026-12-05 on top of v0.2.53. Everything is data plus one relic; no engine code was changed.

## What was added

- **Elemental Energy booster** (`EN-EEN`, TCG-EN 2005-11-16): all 60 cards with their original rarities. It is the only booster after the 2005-05-29 era cutoff. The set's Elemental HERO and Vehicroid cards were previously excluded by `data/content-era.json`; they are now in `data/era-cards.json` and kept across rebuilds through `data/opponent-card-exceptions.json`.
- **Jaden Yuki** (character ID 151, playable from the start). Appended after every opponent identity, so no existing character, opponent or save ID moved. Starting packs: two of his own pack and two Elemental Energy. Signature cards: Avian, Burstinatrix, Clayman, Sparkman, Polymerization, Winged Kuriboh.
- **Jaden's pack** (`DRAFT-JADEN-YUKI`): every Elemental HERO and Winged Kuriboh card printed in the TCG up to Elemental Energy, plus HERO and Winged Kuriboh support from The Lost Millennium (2005-06-01), Cybernetic Revolution (2005-08-17) and Elemental Energy: Hero Signal, Hero Barrier, Bubble Shuffle, Miracle Fusion, Transcendent Wings, and Polymerization. Winged Kuriboh LV9 and later HEROs (Neos and others) are not in the pack because they are later than Elemental Energy.
- **Heroic Union** (relic `heroic_union`, Jaden's starting relic, also sold in shops and usable in Draft): Elemental HERO Fusion Monsters can be Fusion Summoned using any Elemental HERO monsters as materials, as many as the monster lists; other material requirements are ignored. The Lua is in `approved_relic_effects.py`; `android/test_heroic_union.mjs` checks it in the real duel core.

## Files to replace with real art

The sandbox could not download images, so every new image is a plainly labelled placeholder. Replace these files in place (same names); existing art is never overwritten by `tools/add_een_and_jaden.py`.

- `assets/jaden.png` (550x550 transparent portrait) and `assets/character-backgrounds/151.jpg` (character select background)
- `assets/packs/EN-EEN.jpg` and `assets/packs/DRAFT-JADEN-YUKI.jpg` (142x245 booster art)
- Card art, one 610x889 file in `assets/cards/<id>.jpg` and one 96x140 file in `assets/cards-thumb/<id>.jpg` per card. The IDs for every added card are in `data/jaden-card-ids.json`; the placeholders are these (files under about 40 KB):

  - 90374791: Armed Changer
  - 44954628: B.E.S. Tetran
  - 33731070: Beiige, Vanguard of Dark World
  - 97023549: Blade Skater
  - 45898858: Bonding - H2O
  - 66947414: Boss Rush
  - 30548775: Branch!
  - 79126789: Broww, Huntsman of Dark World
  - 6214884: Brron, Mad King of Dark World
  - 61968753: Bubble Shuffle
  - 46910446: Chthonian Alliance
  - 18271561: Chthonian Blast
  - 72287557: Chthonian Polymer
  - 50916353: Chthonian Soldier
  - 10248389: Cyber Blader
  - 65824822: Dark Deal
  - 93554166: Dark World Lightning
  - 21844576: Elemental HERO Avian
  - 59793705: Elemental HERO Bladedge
  - 79979666: Elemental HERO Bubbleman
  - 58932615: Elemental HERO Burstinatrix
  - 84327329: Elemental HERO Clayman
  - 35809262: Elemental HERO Flame Wingman
  - 20721928: Elemental HERO Sparkman
  - 83121692: Elemental HERO Tempest
  - 61204971: Elemental HERO Thunder Giant
  - 10526791: Elemental HERO Wildedge
  - 86188410: Elemental HERO Wildheart
  - 11460577: Etoile Cyber
  - 31887905: Familiar-Possessed - Aussa
  - 68881649: Familiar-Possessed - Eria
  - 4376658: Familiar-Possessed - Hiita
  - 31764353: Familiar-Possessed - Wynn
  - 19394153: Feather Shot
  - 71060915: Feather Wind
  - 93431518: Gateway to Dark World
  - 78004197: Goldd, Wu-Lord of Dark World
  - 44676200: Hero Barrier
  - 22020907: Hero Signal
  - 23309606: Infernal Incinerator
  - 54976796: Level Limit - Area A
  - 61850482: Level Modulation
  - 45906428: Miracle Fusion
  - 70948327: Nanobreaker
  - 27581098: Non-Fusion Area
  - 24643836: Ojamagic
  - 98259197: Ojamuscle
  - 67169062: Pot of Avarice
  - 6337436: Rapid-Fire Magician
  - 23421244: Reborn Zombie
  - 91597389: Roll Out!
  - 5498296: Scarr, Scout of Dark World
  - 32619583: Sillva, Warlord of Dark World
  - 92219931: Simultaneous Loss
  - 29826127: The Forces of Darkness
  - 25573054: Transcendent Wings
  - 51638941: V-Tiger Jet
  - 58859575: VW-Tiger Catapult
  - 96300057: W-Wing Catapult
  - 85066822: Water Dragon
  - 28604635: Weed Out
  - 57116033: Winged Kuriboh
  - 98585345: Winged Kuriboh LV10
  - 7459013: Zure, Knight of Dark World

Then run `python tools/build_android.py --sync-only` to refresh the bundle.

## Known gaps

- **Translations:** card text and the new packs' summaries are English only. `android/test_i18n.mjs` reports 8 untranslated strings (Dark World option prompts and three pack summaries); the game shows English for them. `tools/add_nov23_toon_cards.py` shows the author's way of importing the official 8-language text from mycard's locale databases.
- **Existing failures:** 28 JavaScript tests and 4 Python tests already failed before these changes (Windows-only paths such as `runtime/ai/node.exe` and `python/python.exe`, a missing Android JDK, and similar).
- **Release policy:** `AGENTS.md` says to publish only on a requested release. Nothing here was committed, pushed or published.

## Rebuilding

`python tools/add_een_and_jaden.py` re-adds the cards and packs (it changes nothing if they are already there). `python tools/build_android.py --sync-only` refreshes the web bundle; the APK build also needs the Android SDK and JDK under `dependencies/android/`.
