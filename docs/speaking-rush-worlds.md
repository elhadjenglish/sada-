# Speaking Rush: Worlds

Content source: the reviewed workbook "Speaking Rush – Worlds 1-3 content", exported to
`content/speaking-rush-words.csv` and `content/speaking-rush-levels.csv`.
`node scripts/worlds-content.mjs` turns them into `src/lib/worldsContent.js` (do not edit that file by hand).
`tests/worlds.test.mjs` fails if the generated file and the CSV files ever differ, and the generator refuses
content whose counts don't match the Levels sheet or whose twins aren't real pairs.

## Decisions where the workbook left room
- Twins: the word to say glows; its twin falls beside it as a decoy. The decoy landing costs nothing.
  Saying the decoy = Wrong (−30) or Close for pairs the workbook marks "Close (no penalty)" (leave / leaf).
- Accuracy = (Perfect + 0.6 × Close) / (Perfect + Close + Wrong + Missed).
  Wrong words (including twin mix-ups) lower accuracy, cost 30 points and rule out 3 stars; missed words lower accuracy.
  "Didn't catch that" (noise) is never counted. Speech-engine problems pause the stage, so nothing falls meanwhile.
- Running out of lives = stage not finished = no stars.
- Review uses single words only (levels 1–5, twins included). Phrases are not reviewed: the recogniser matches
  whole phrases literally, which is not reliable enough to judge a phrase as "missed pronunciation".
  Order: last result missed or twin mix-up, then Close, then filler from levels 1–4 (seeded shuffle).
- Recall, Speed, Review fill and Boss are chosen with a seed made of world, stage and number of plays:
  deterministic (testable) but different on each replay.
- Boss: 6 words (levels 1–4), 2 complete twin pairs (4 items, with decoys), 2 phrases, 4 Recall items
  (levels 1, 2, 4, not among the 6 words). Two of the 16 are gold, as in Speed.
- Pronunciation tips appear only in Sound and Twins stages (before the stage, and after a miss or a Close).
  The /ð/ label on mother / father / brother (Learn) is kept in the data but no tip is shown there.
- Accepted spellings (week / weak, pear / pair...) count as the word itself.
- No sound "mastery" percentage is shown anywhere.

## Progress
Saved on the phone under `sada-rush-worlds-v1` (separate from Free Play `sada-rush-v1` and from saved words).
Unreadable data is copied to `sada-rush-worlds-v1-unreadable` before it is replaced; unknown or invalid parts are dropped.
Unlocks are worked out from the stars, never stored, so they can't get out of step.

## Wrong answers (Worlds only)
- Penalty per word, per attempt of a stage: first wrong −30, second −15, then −5 each. A retry starts fresh.
- The wrong answer counts against the word it was aimed at: the twin it was mistaken for, otherwise the word nearest
  the ground. With no word on screen nothing is counted.
- The score can go below zero; it is never clamped. Stars come only from accuracy, never from the score.
- One listening session gives at most one answer: a recogniser callback that fires twice is applied once.
- The same penalty rule is used in Free Play and Duel (one function: `wrongPenalty` in `src/lib/rush.js`).

## Wrong-answer penalties in every mode (Worlds, Free Play, Duel)

- Per word: 1st wrong −30, 2nd −15, 3rd and later −5. A different word starts again at −30.
- The score may go below zero. It is never clamped.
- Counters reset with every new game, stage attempt or duel.
- Which word a wrong answer counts against: the word closest to the ground (Worlds twins: the real word of the pair, never the decoy).
- No word on screen, noise, "no match", engine errors, timeouts → never a penalty.
- One listening session gives at most one answer. A second callback for the same session is ignored
  (Free Play and Worlds: `applySpeech` / `applyStage` take the session id; Duel: the phone adds at most one log entry per session).
- Duel: the server replays each player's log with `replayDuel` (src/lib/battle.js), the same code the phones run, so the
  per-word counters are rebuilt from the log in order and the official score is identical everywhere. Two log entries
  closer than 250 ms are refused by the server (`logProblem`), so a duplicated entry can't count twice.
- Unchanged: Perfect/Close points, speed bonus, combo, fever, golden and heart words, hearts and missed words.

## Falling words: look and animation

Shared component `src/components/RushField.jsx` (geometry in `src/lib/rushField.js`), used by all three modes.
- Lanes (23% / 50% / 77%), fall speed, spawn timing and word order are unchanged; only the drawing changed.
- Words move with `transform: translate3d` (no layout work per frame); every animation uses transform/opacity only.
- Entrance pop, slow sway, pulsing red ring near the ground, light sweep on golden words, beating heart icon.
- Hit: the word bursts (gold ring for Perfect). Wrong: the aimed word wiggles and the field edge flashes red (the field no
  longer shakes). Missed: the word sinks and fades. Golden word: "Slow time" flash. Fever: glowing border. Hearts drop or pop back.
- Reduced motion (system setting): no sway, pops, wiggles, sweeps or bursts; feedback text fades in place and stays readable.

## Navigation
`src/lib/worldsNav.js` is the screen's state machine: map → card → playing → (Try again | map | Next).
Next: back to the map, the token travels along the path to the next open stage while the map scrolls with it,
the path fills in, the node unlocks, then its card opens. The game starts only on Start. Taps are ignored during
the transition; with reduced motion the map jumps and the card opens at once.

Speech recognition and judging (all modes): see [SPEECH_RECOGNITION.md](SPEECH_RECOGNITION.md).
