# Interservice

A competitive-but-collaborative card game in the vein of Punto: everyone plays cards from their hand onto one shared document on the table — themed around the EU Commission's **interservice consultation**, where Directorates-General fight over the wording of a draft proposal.

Browser-based, **singleplayer only** (one human vs 1–4 AI opponents). No backend; static deployment.

> **Satire notice:** a stylised satire of EU policy-drafting customs, inspired by real practices of EU policy drafting. The factions (Trade / Environment / Competition / Budget / Legal Service) are obviously simplified caricatures. No real proposals, persons, institutions' decisions or verifiable events are depicted.

## Run it

```bash
npm install
npm run dev        # dev server
npm run build      # static build in dist/
npm run preview    # serve the static build
```

Open the page, pick your DG, the table size (2–5 participants), AI difficulty, and optionally put the Legal Service at the table. No account, no network.

## Rules (short version)

- Each participant is one DG with a hand of 6 **position cards** (value 1–5) from their faction deck, plus **Red Ink** action cards mixed in (~1 in 5).
- On your turn: optionally play one Red Ink card, then **place one card** onto the shared 7×7 **Draft**, orthogonally adjacent to an existing card. Then draw back up to 6.
- You may not cover an opponent's card of **higher** value; your own cards always; "red line" blockers never (the Legal Service trumps everything).
- **Win — the agreed line:** 4 of your colour in a row (any direction). *"I think we have general agreement on this."*
- **Win — Clean Adoption:** empty your hand on a turn with **zero unresolved conflicts** (adjacent face-up cards of different colours).
- **Brussels Marathon:** if the 7×7 board fills, most visible cards win on points.
- The **Legal Service** is a wildcard: colourless cards, may cover anything, breaks lines, and can only win by Clean Adoption. Not playable by the human in v1.

The full rulebook fits on one in-game screen (How to play).

## Architecture — multiplayer-ready, not built

```
src/
  engine/          pure, serializable rules engine — no DOM, no timers, no I/O
    types.ts       GameState / Action / Card — all plain JSON-safe data
    rng.ts         seeded RNG (mulberry32); RNG state lives inside GameState
    cards.ts       factions, deck building, Red Ink catalogue
    state.ts       createGame(), cloneState()
    rules.ts       placement legality, conflicts, line scan, win detection
    actions.ts     applyAction(state, action) -> state   (the ONLY mutator)
    ai.ts          heuristic AI with lookahead depth (difficulty)
  headless/
    autoplay.ts    auto-play N games, win-rate statistics (node + browser)
  ui/              DOM + Canvas front-end (input source: the human)
    main.ts        screens, game loop, tutorial, headless/demo modes
    board.ts       canvas board renderer (colour + icon + border pattern)
    strings/       EN / FR / DE / ES string files
```

The engine is a **pure, serializable state machine**: `applyAction(state, action) → state`. Player actions are decoupled from input sources — the human UI, the AI, and a future network peer all just produce `Action` objects. Multiplayer (hot-seat, online, lobbies) can be added later by feeding remote actions into the same boundary, without an engine rewrite. No multiplayer code is shipped in v1.

Determinism: every game is seeded; the seed is shown on the game-over screen.

## Headless testing / auto-play statistics

```bash
npm run test:headless     # 1000 AI-vs-AI games, prints win-rate stats, checks acceptance criteria
```

or in a browser (e.g. headless Firefox):

```
?headless=1&games=1000&seed=42   → JSON stats in <pre id="headless-result">, title = HEADLESS_DONE
?demo=1                          → auto-started demo game for screenshots
```

Acceptance targets (checked by `scripts/autoplay.mjs`): no faction above ~35% win rate over 1000 games; the Legal Service wins exclusively by Clean Adoption; all three win conditions occur.

## Accessibility & i18n

- Factions are encoded by **colour + icon + border pattern** (colour-blind safe).
- All UI text lives in `src/ui/strings/` (EN/FR/DE/ES); language selectable on the setup screen.
- Keyboard navigable (arrows + Enter, number keys 1–9 select hand cards, Esc cancels); tooltips are real text; layout scales down to 50% zoom.
- Settings and win statistics persist in `localStorage`.
