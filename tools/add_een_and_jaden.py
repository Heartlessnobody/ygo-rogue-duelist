"""Custom build (2026-12-05): adds the Elemental Energy booster and Jaden Yuki's unique draft pack.

Elemental Energy (TCG-EN, 2005-11-16) is later than the 2005-05-29 era cutoff and its set holds Elemental HERO and
Vehicroid cards, which data/content-era.json excludes. Like the Toon and Plant additions (tools/add_nov23_toon_cards.py),
the cards go into data/era-cards.json (the pool the game reads) and data/opponent-card-exceptions.json (so
tools/build_content.py keeps them on a rebuild), with card data and English text from runtime/expansions/cards.cdb.

Jaden's pack (DRAFT-JADEN-YUKI) holds every Elemental HERO and Winged Kuriboh card printed in the TCG up to and including
Elemental Energy, plus the HERO and Winged Kuriboh support printed in those sets: The Lost Millennium (2005-06-01),
Cybernetic Revolution (2005-08-17) and Elemental Energy.

Missing card, pack and portrait art is replaced with a plainly labelled placeholder so the build runs; swap in real files
at the same paths (see docs/CUSTOM-JADEN-BUILD.md). Existing art is never overwritten. Re-running changes nothing.

Usage: python tools/add_een_and_jaden.py
"""
import json, sqlite3, textwrap
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
RACES = {1: 'Warrior', 2: 'Spellcaster', 4: 'Fairy', 8: 'Fiend', 16: 'Zombie', 32: 'Machine', 64: 'Aqua', 128: 'Pyro', 256: 'Rock',
         512: 'Winged Beast', 1024: 'Plant', 2048: 'Insect', 4096: 'Thunder', 8192: 'Dragon', 16384: 'Beast', 32768: 'Beast-Warrior',
         65536: 'Dinosaur', 131072: 'Fish', 262144: 'Sea Serpent', 524288: 'Reptile'}
ATTRIBUTES = {1: 'EARTH', 2: 'WATER', 4: 'FIRE', 8: 'WIND', 16: 'LIGHT', 32: 'DARK', 64: 'DIVINE'}
EEN_DATE, TLM_DATE, CRV_DATE = '2005-11-16', '2005-06-01', '2005-08-17'

# Elemental Energy (EEN-EN001..060), rarities from the TCG-EN set list. C = Common, R = Rare, SR = Super Rare, UR = Ultra Rare,
# UtR = Ultimate Rare.
EEN = [
    ('Zure, Knight of Dark World', 'C'), ('V-Tiger Jet', 'C'), ('Blade Skater', 'C'), ("Queen's Knight", 'R UtR'),
    ("Jack's Knight", 'R UtR'), ("King's Knight", 'R UtR'), ('Elemental HERO Bladedge', 'SR UtR'), ('Elemental HERO Wildheart', 'C'),
    ('Reborn Zombie', 'C'), ('Chthonian Soldier', 'R UtR'), ('W-Wing Catapult', 'C'), ('Infernal Incinerator', 'C'),
    ('Hydrogeddon', 'C'), ('Oxygeddon', 'C'), ('Water Dragon', 'SR UtR'), ('Etoile Cyber', 'C'), ('B.E.S. Tetran', 'SR UtR'),
    ('Nanobreaker', 'C'), ('Rapid-Fire Magician', 'R UtR'), ('Beiige, Vanguard of Dark World', 'C'),
    ('Broww, Huntsman of Dark World', 'R UtR'), ('Brron, Mad King of Dark World', 'R UtR'), ('Sillva, Warlord of Dark World', 'R UtR'),
    ('Goldd, Wu-Lord of Dark World', 'SR UtR'), ('Scarr, Scout of Dark World', 'C'), ('Familiar-Possessed - Aussa', 'C'),
    ('Familiar-Possessed - Eria', 'C'), ('Familiar-Possessed - Hiita', 'C'), ('Familiar-Possessed - Wynn', 'C'),
    ('VW-Tiger Catapult', 'C'), ('VWXYZ-Dragon Catapult Cannon', 'SR UtR'), ('Cyber Blader', 'SR UtR'),
    ('Elemental HERO Rampart Blaster', 'UR UtR'), ('Elemental HERO Tempest', 'UR UtR'), ('Elemental HERO Wildedge', 'UR UtR'),
    ('Elemental HERO Shining Flare Wingman', 'UR UtR'), ('Pot of Avarice', 'SR UtR'), ('Dark World Lightning', 'C'),
    ('Level Modulation', 'C'), ('Ojamagic', 'C'), ('Ojamuscle', 'C'), ('Feather Shot', 'R UtR'), ('Bonding - H2O', 'C'),
    ('Chthonian Alliance', 'R UtR'), ('Armed Changer', 'R UtR'), ('Branch!', 'C'), ('Boss Rush', 'C'), ('Gateway to Dark World', 'C'),
    ('Hero Barrier', 'R UtR'), ('Chthonian Blast', 'R UtR'), ('The Forces of Darkness', 'C'), ('Dark Deal', 'C'),
    ('Simultaneous Loss', 'C'), ('Weed Out', 'C'), ('The League of Uniform Nomenclature', 'C'), ('Roll Out!', 'C'),
    ('Chthonian Polymer', 'C'), ('Feather Wind', 'C'), ('Non-Fusion Area', 'C'), ('Level Limit - Area A', 'R UtR'),
]
RARITY = {'C': 'Common', 'R': 'Rare', 'SR': 'Super Rare', 'UR': 'Ultra Rare', 'UtR': 'Ultimate Rare'}

# Extra cards that join Jaden's pack from the sets before Elemental Energy: name -> first TCG printing date.
JADEN_EARLIER = {
    'Elemental HERO Avian': TLM_DATE, 'Elemental HERO Burstinatrix': TLM_DATE, 'Elemental HERO Clayman': TLM_DATE,
    'Elemental HERO Sparkman': TLM_DATE, 'Winged Kuriboh': TLM_DATE, 'Elemental HERO Flame Wingman': TLM_DATE,
    'Elemental HERO Thunder Giant': TLM_DATE, 'Hero Signal': TLM_DATE,
    'Winged Kuriboh LV10': CRV_DATE, 'Elemental HERO Bubbleman': CRV_DATE, 'Miracle Fusion': CRV_DATE, 'Bubble Shuffle': CRV_DATE,
    'Transcendent Wings': CRV_DATE,
}
# Jaden's pack. Polymerization is already in the game (Elemental HERO Fusions need it).
JADEN_COMMON = ['Elemental HERO Avian', 'Elemental HERO Burstinatrix', 'Elemental HERO Clayman', 'Elemental HERO Sparkman',
                'Elemental HERO Bubbleman', 'Elemental HERO Wildheart', 'Hero Signal', 'Hero Barrier', 'Bubble Shuffle', 'Polymerization']
JADEN_RARE = ['Elemental HERO Flame Wingman', 'Elemental HERO Thunder Giant', 'Elemental HERO Bladedge',
              'Elemental HERO Rampart Blaster', 'Elemental HERO Tempest', 'Elemental HERO Wildedge',
              'Elemental HERO Shining Flare Wingman', 'Winged Kuriboh', 'Winged Kuriboh LV10', 'Miracle Fusion', 'Transcendent Wings']


def kind(typ):
    if typ & 1:
        if typ & 0x40:
            return 'Fusion Monster'
        if typ & 0x80:
            return 'Ritual Monster'
        if typ & 0x2000:
            return 'Synchro Monster'
        if typ & 0x400000:
            return 'Toon Monster'
        return 'Effect Monster' if typ & 32 else 'Normal Monster'
    return 'Spell Card' if typ & 2 else 'Trap Card'


def spell_race(typ):
    for bit, name in ((0x10000, 'Quick-Play'), (0x20000, 'Continuous'), (0x40000, 'Equip'), (0x80000, 'Field'), (0x80, 'Ritual'), (0x100000, 'Counter')):
        if typ & bit:
            return name
    if typ & 4:
        return 'Counter' if typ & 0x100000 else 'Continuous' if typ & 0x20000 else 'Normal'
    return 'Normal'


def card_id(db, name):
    # The lowest passcode with no alias is the card's real printing; alternate-art passcodes alias it.
    row = db.execute('select d.id from datas d join texts t on t.id=d.id where t.name=? and d.alias=0 order by d.id', (name,)).fetchone()
    assert row, name
    return row[0]


def build_card(db, cid, date):
    _, ot, alias, setcode, typ, atk, defense, level, race, attr, cat = db.execute('select * from datas where id=?', (cid,)).fetchone()
    txt = db.execute('select * from texts where id=?', (cid,)).fetchone()
    monster = typ & 1
    if monster:
        card_race = RACES.get(race, 'Normal')
    else:
        card_race = 'Counter' if typ & 0x100000 and typ & 4 else 'Continuous' if typ & 0x20000 else spell_race(typ)
    return dict(id=cid, name=txt[1], desc=txt[2].replace('\r\n', '\n'), type=kind(typ), race=card_race, attribute=ATTRIBUTES.get(attr, ''),
                level=level & 255, atk=atk if monster else 0, defense=defense if monster else 0, date=date, sets=[],
                image=f'https://images.ygoprodeck.com/images/cards/{cid}.jpg',
                data=dict(code=cid, alias=alias, setcodes=[(setcode >> n) & 65535 for n in (0, 16, 32, 48) if (setcode >> n) & 65535],
                          type=typ, level=level & 255, attribute=attr, race=str(race), attack=atk if monster else 0,
                          defense=defense if monster else 0, lscale=(level >> 24) & 255, rscale=(level >> 16) & 255, link_marker=0),
                strings=[s or '' for s in txt[3:19]])


def font(size):
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def placeholder(path, size, title, subtitle='PLACEHOLDER ART', fill=(34, 40, 64), thumb=False):
    if path.exists():
        return False
    path.parent.mkdir(parents=True, exist_ok=True)
    w, h = size
    im = Image.new('RGB', size, fill)
    d = ImageDraw.Draw(im)
    d.rectangle([4, 4, w - 5, h - 5], outline=(200, 170, 90), width=max(2, w // 80))
    big = font(max(9, w // (9 if thumb else 14)))
    lines = textwrap.wrap(title, width=14 if thumb else 22) or [title]
    y = h // 3
    for line in lines:
        box = d.textbbox((0, 0), line, font=big)
        d.text(((w - (box[2] - box[0])) // 2, y), line, fill=(240, 235, 220), font=big)
        y += (box[3] - box[1]) + max(3, w // 60)
    if not thumb:
        small = font(max(8, w // 26))
        box = d.textbbox((0, 0), subtitle, font=small)
        d.text(((w - (box[2] - box[0])) // 2, h - h // 8), subtitle, fill=(200, 170, 90), font=small)
    im.save(path, quality=90)
    return True


def main():
    db = sqlite3.connect(ROOT / 'runtime/expansions/cards.cdb')
    era_path, exc_path, pack_path = ROOT / 'data/era-cards.json', ROOT / 'data/opponent-card-exceptions.json', ROOT / 'data/packs.json'
    era = json.loads(era_path.read_text(encoding='utf8'))
    exceptions = json.loads(exc_path.read_text(encoding='utf8'))
    packs = json.loads(pack_path.read_text(encoding='utf8'))
    have, have_exc = {c['id'] for c in era}, {c['id'] for c in exceptions}
    by_name = {c['name']: c['id'] for c in era}

    wanted = {name: EEN_DATE for name, _ in EEN}
    for name, date in JADEN_EARLIER.items():
        wanted.setdefault(name, date)
    for name in JADEN_COMMON + JADEN_RARE:
        wanted.setdefault(name, '')
    ids = {}
    for name, date in wanted.items():
        cid = by_name.get(name) or card_id(db, name)
        ids[name] = cid
        if cid in have:
            continue
        card = build_card(db, cid, date)
        era.append(card)
        have.add(cid)
        if cid not in have_exc:
            exceptions.append(card)
            have_exc.add(cid)
        print('card', cid, card['name'], card['type'], card['race'], card['date'])

    made = 0
    for name, cid in ids.items():
        card = next(c for c in era if c['id'] == cid)
        made += placeholder(ROOT / f'assets/cards/{cid}.jpg', (610, 889), card['name'])
        made += placeholder(ROOT / f'assets/cards-thumb/{cid}.jpg', (96, 140), card['name'], thumb=True)
    print('placeholder card images:', made)

    # Elemental Energy booster.
    common = sorted(ids[n] for n, r in EEN if r == 'C')
    rare = sorted(ids[n] for n, r in EEN if r != 'C')
    rarities = {str(ids[n]): [RARITY[x] for x in r.split()] for n, r in EEN}
    een = dict(id='EN-EEN', name='Elemental Energy', region='EN', code='EEN', date=EEN_DATE, image='', common=common, rare=rare, size=9,
               rarities=rarities, rare_display=rare, rarity_source='Original set printings (TCG-EN set list, yugipedia.com/wiki/Elemental_Energy)')
    # Jaden Yuki's draft pack.
    jaden = dict(id='DRAFT-JADEN-YUKI', name='Jaden Yuki', region='CUSTOM', code='JADEN-YUKI', draft_only=True, size=9, image='',
                 common=sorted(ids[n] for n in JADEN_COMMON), rare=sorted(ids[n] for n in JADEN_RARE),
                 rare_display=[ids[n] for n in JADEN_RARE],
                 rarities={**{str(ids[n]): ['Common'] for n in JADEN_COMMON}, **{str(ids[n]): ['Rare'] for n in JADEN_RARE}},
                 reward_pack='EN-EEN')
    for pack in (een, jaden):
        index = next((i for i, p in enumerate(packs) if p['id'] == pack['id']), None)
        if index is None:
            packs.append(pack)
            print('pack added', pack['id'], len(pack['common']), len(pack['rare']))
        else:
            print('pack kept', pack['id'])
        placeholder(ROOT / f'assets/packs/{pack["id"]}.jpg', (142, 245), pack['name'], fill=(52, 38, 70))
    era_path.write_text(json.dumps(era, ensure_ascii=False, indent=2) + '\n', encoding='utf8')
    exc_path.write_text(json.dumps(exceptions, ensure_ascii=False, indent=2) + '\n', encoding='utf8')
    pack_path.write_text(json.dumps(packs, ensure_ascii=False, indent=2) + '\n', encoding='utf8')
    (ROOT / 'data/jaden-card-ids.json').write_text(json.dumps(ids, indent=2) + '\n', encoding='utf8')


if __name__ == '__main__':
    main()
