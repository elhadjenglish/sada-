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
- Free Play and Duel keep their own scoring (−30, not below zero).

## Navigation
`src/lib/worldsNav.js` is the screen's state machine: map → card → playing → (Try again | map | Next).
Next: back to the map, the token travels along the path to the next open stage while the map scrolls with it,
the path fills in, the node unlocks, then its card opens. The game starts only on Start. Taps are ignored during
the transition; with reduced motion the map jumps and the card opens at once.
