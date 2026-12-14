# Duelist AI for Rogue Duelist 0.2.61

This branch starts at [Thronior/main, 72dad293](https://github.com/Thronior/ygo-rogue-duelist/commit/72dad2936c42436d08a8a4bcbaca0cc8d24ab12f). It changes the shared CPU decision process. The card pool, decks, relic effects and mod loader are unchanged. No mod or additional database is required.

## Choosing a CPU policy

Advanced AI is off by default. On the New Run character screen, enable it for the selected duelist’s opponents. The run stores the choice across saves and restarts. Older runs use standard AI.

In Watch CPU Duel, select a CPU tab and use the switch beside the deck controls. Each seat keeps its own choice, independent of deck tier. In Free Duels the switch appears only for CPU seats, including the partner and both opponents in Tag Duel. For tournaments, set the switch in the slot picker before choosing the entrant. The choice follows that entrant through watched and skipped matches.

## What changes with Advanced AI on

| Decision | Upstream behaviour | Changes in this branch |
| --- | --- | --- |
| Evaluating unfamiliar cards | Uses existing card plans and general heuristics. | Builds profiles from engine data, printed text, structured effects and recognised Lua patterns. Where possible, evaluates the specific effect offered by the engine, including costs and valid targets. |
| Summons and materials | Uses existing summon priorities and selection rules. | Accounts for projected stats and summon effects, recognises family-wide Ritual spells and prefers expendable legal Fusion materials. |
| Attacking | Uses battle heuristics and a planner for expert play and potential wins. | Checks for damage reflection, protection and retaliation. Also considers attack sequences when behind or facing a first-hit shield. |
| Persistent player LP | Focuses on the current duel. | Keeps winning attacks first. When facing a likely lethal counterattack, imminent deck-out or a large LP deficit without a strong board, compares lines by damage to the player. |
| Visible relics | Provides active relic identifiers and stat information. | Supplies public rules and supported conditional modifiers. Tracks observed shield use and can lead with a lower-value activation to protect a stronger one. |

For example, against a fresh Solemn Relic, the CPU can play Red Medicine before Raigeki. With no negate it can use Raigeki first. The engine still decides which actions are legal and resolves effects.

## Scope and limits

The CPU retains existing specialised strategies. The new layer interprets supported patterns without executing script text itself. New cards and relics using those patterns can benefit automatically. Complex Lua, unfamiliar conditions, hidden information and multi-turn combos remain uncertain. The pressure rule estimates danger from the current position. It does not calculate a win probability.

## Checking the change

From the repository root with the normal web build dependencies and pinned submodules available, generate web data and run the checks below. The sync step does not build an APK.

```sh
python tools/build_android.py --sync-only
node android/test_ai_seats.mjs
node android/test_effect_model.mjs python
node android/test_rogue_policy.mjs python
node android/test_battle_trades.mjs
node android/test_attack_safety.mjs
node android/test_flags_dec13_cpu.mjs
```

The first three tests cover seat settings, tag rotation, unfamiliar IDs, effect selection, conditional relics, negate bait, damage shields and winning lines. Replay checks in upstream suites require their separate local fixtures. A completed simulation checks stability and does not establish a win-rate improvement.
