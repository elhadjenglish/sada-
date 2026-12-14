# Speaking Rush: speech recognition and pronunciation judging

> **13 Dec 2026: Judge v4 = Judge v3.1 + the optional accuracy pack (every mode).**
> - **What:** when Judge v3.1 would not give a clear Perfect, the phone runs the accuracy pack's phoneme model
>   (wav2vec2 lv-60 espeak, Apache-2.0; `model_mm_int8.onnx` from this repository's release `accuracy-model-v1`,
>   1 copy, 2 CPU threads) on the same recording and the page decides with a few numbers per word (src/lib/phonemes.js).
>   Measured on the Infinix Hot 40 Pro: 0.51 s per word (median; slowest 0.71 s), about 380 MB of memory.
> - **Where:** one place, `evaluate()` in pronounce.js (`opts.phonemes`), so Speech check, Free Play, all Worlds stages,
>   Duel and the Duel server judge the same way. The voice layer (rushVoice.js `withPhonemes`) asks the phone only when
>   the screen passes `judgeTargets` and the pack is usable; the answer waits at most 4 s, else Judge v3.1.
> - **Without it** (no accuracy pack, too little memory, the browser, the phone's recogniser, old Duel logs): Judge v3.1,
>   unchanged. Judge v3.1's rule stays: the recogniser's own word alone never gives Wrong (a "different word" Wrong also
>   needs the phoneme model's own reading to be far from the word).
> - **Rules** (thresholds `V4` in phonemes.js, all chosen on the DEV runs A, C, R1, R2, R4 of 8-9 Dec only):
>   Wrong when a taught sound (p/b, v/f, th/t/s/f, dh/d/z) or the rival clearly wins; "th heard as s" is overruled when
>   the model-free hiss check finds no s-like hiss where the th is (quieter than -14 dB); unaspirated p (no clear b:
>   phoneme b-score < 4 and recogniser b-over-p < 5) = **Close, "add a puff of air"**; Unclear becomes Close when the
>   sounds fit the word; noisy recordings never become Wrong.
> - **Puff tip (13 Dec, advice only):** when a word with p is already Close for another reason and the phoneme model
>   leaned towards b (b-score > 0), the label adds "add a puff of air" (`tip4` / hit `tip`). It never changes the
>   verdict, reason or points: 682 recorded takes compared, 0 differences; the tip appears on 17 (e.g. "Mab" for map).
> - **Judge frozen** at these thresholds after the phone test of 13 Dec; change them only with a new labelled round.
> - **Duel:** each log entry may carry `pk` (cleanPhonemes: at most 8 words, rounded numbers); the server replays it.
> - **Measured offline** on the labelled Speech check exports (Judge v3.1 -> Judge v4; ChatGPT voice separately):
>
>   | | correct: Wrong | correct: Unclear | rivals told apart | ben/banana | deliberate errors caught |
>   |---|---|---|---|---|---|
>   | dev | 4 -> 0 / 123 | 19 -> 1 | 26 -> 32 / 33 | 4 -> 9 / 9 | 3 -> 5 / 13 |
>   | held-out (B, D, R3, R5, 11 Dec) | 8 -> 7 / 250 | 47 -> 8 | 57 -> 72 / 72 | 10 -> 16 / 18 | 3 -> 7 / 15 |
>   | ChatGPT voice | 0 -> 3 / 52 (all on the half-speed copy) | 10 -> 3 | 14 -> 14 / 16 | 2 -> 3 / 4 | - |
>
>   The phoneme model was asked on 60 % of dev takes (54 of 123 correct words). Not independent: the hiss rule and the
>   "of" exception were designed after looking at held-out mistakes (thresholds still from dev). The p rule turns two
>   held-out deliberate errors ("Shib", "peace") into Close with the puff tip. Known misses: dev R1 "sick" on the thick
>   card is credited (a quiet s); 13 Dec "Mums" for month stays Wrong (hiss -13.9 dB, just above the -14 dB line).
> - **Accuracy pack panel** (Free Play and Speech check, after the speech pack): optional, 340 MB, Wi-Fi recommended.
>   The speed panel ("Developer test") is hidden: tap the "Accuracy pack" title 7 times to show or hide it.
> - **Rollback:** reverting this one commit restores Judge v3.1 (and the earlier test build).

> **12 Dec 2026: accuracy pack, test stage (speed and memory on the phone only; no verdict changes).**
> The offline bake-off on the labelled Speech check exports (dev = runs A, C, R1, R2, R4; held-out = B, D, R3, R5 and all
> 11 Dec runs) found that a phoneme model as a second opinion next to Parakeet 110M catches lesson-sound errors the word
> model "corrects" (fife, broud, Mab). Licence check: the small model first proposed (bobboyms 41h) was dropped, its
> training audio has no stated licence. Chosen: facebook/wav2vec2-lv-60-espeak-cv-ft (Apache-2.0; Common Voice CC0 +
> LibriSpeech/Libri-Light), ONNX export by onnx-community (Apache-2.0), pinned revision c69750f.
> First phone test (12 Dec, 39 takes): the int8 file (model_int8.onnx, 303 MB) never loaded: its ConvInteger layers have
> int8 weights, which ONNX Runtime 1.23.2 (sherpa-onnx 1.12.33's runtime) does not implement (reproduced on desktop ORT
> 1.23.2; the bake-off had used ORT 1.29). Replaced by the 4-bit file model_q4.onnx (231 MB, MatMulNBits; loads on
> 1.23.2). Offline on ORT 1.23.2, thresholds re-chosen on dev only: held-out Wrong on correct 5/250, Unclear 8/250,
> rivals apart 71/72, ben/banana 15/18, deliberate errors caught 9/15 (Judge v3.1 replay: 8, 47, 57, 10, 3).
> Second phone test (12 Dec, 4-bit file, 39 takes + 74 replays): loads in 1.2 s, then **1.17 s per word** (median; slowest
> 1.74 s), app memory 420 -> about 900 MB, no crash. Too slow (bar: about 0.6 s median, 1 s slowest). Cutting silence
> before the model saved only 12% (offline). Now testing **model_mm_int8.onnx** (356 MB): only the transformer's MatMul
> layers in int8, the first sound layers in float (loads on ORT 1.23.2; 2.1x faster than the 4-bit file on a desktop
> CPU). Not on Hugging Face, so it is built by `.github/workflows/accuracy-model.yml` (run by hand) with pinned tools
> (android-poc/scripts/requirements-accuracy-model.txt) and published as the asset of the release `accuracy-model-v1`
> of this public repository; the workflow publishes only a file whose SHA-256 equals the one in AccuracyPackCore.kt
> (the same tools give the same file on Python 3.11 and 3.13). Offline on ORT 1.23.2, thresholds re-chosen on dev:
> held-out Wrong on correct 8/250, Unclear 8, rivals apart 71/72, ben/banana 16/18, deliberate errors caught 9/15.
> The probe now loads the model twice (2 and 4 CPU threads; the 4-thread copy only with 1.5 GB still free) and times
> both on every take, alternating which runs first: `ms2`, `ms4`, `first` in the probe line (`ms` = 2 threads).
> - It is a separate, optional **accuracy pack** (AccuracyPack.kt / AccuracyPackCore.kt): its own Download / Delete,
>   never in the APK, each file accepted only with the size and SHA-256 recorded in AccuracyPackCore.
> - Test stage: Speech check > "Developer test: accuracy pack speed" > "Measure it after every take". After each take's
>   verdict has been sent, PhonemeProbe runs the model on the same recording and stores a `probe` line with the recording
>   (time of the model, time with Sada, frames, its phonemes, the app's peak / current memory, PSS, native heap, the
>   phone's total / free memory). It comes out in "Save recordings to Downloads". "Judge recordings again" measures too.
>   It never changes a verdict; every result is still Judge v3.1. Not loaded under 3.5 GB of phone memory, under 900 MB
>   free, or when Android reports low memory (the line says "skipped" and why).
> - It runs on the engine's worker after the result, so the two models never share the CPU; the next take's mic opens
>   after it finishes (the waiting time shown for the following take is not representative while it is on).
> - Next step only if the phone's time per word is acceptable: the hybrid judge (phoneme check when Parakeet is not sure,
>   hiss check for th, unaspirated p = Close "add a puff of air", Duel logs with the small numbers).

> **7 December 2026: audit after the first real-phone Speech check (Infinix X6837, phone microphone).**
>
> Root causes found
> 1. The acoustic referee could not separate words. sherpa-onnx's `KeywordSpotter.createStream(keywords)` ADDS the given
>    keywords to the spotter's default list (sherpa-onnx v1.12.33, keyword-spotter-transducer-impl.h, CreateStream:
>    `current_ids.insert(..., keywords_id_ ...)`), and Sada's spotter had all ~300 game words as defaults; Sada also counted
>    any detection as a detection of the candidate. So both candidates always got the same score: 0.00 or 0.92 (the top of
>    the threshold search). Seen in the build log for every pair, and on the phone ("both zero").
> 2. "tree" written as "Three." was Perfect: the judge trusted the transcript alone. The transcript of a single short word
>    is a guess; on synthetic speech the model wrote the twin as the target in 12 of 432 pair clips (9 of them three/tree).
> 3. Android's recogniser given the stored recording (EXTRA_AUDIO_SOURCE) answers with empty results on this phone: it
>    gives no evidence. Speech check now detects this and gives the phone's recogniser a live second take instead.
>
> What changed
> - The referee is replaced. The speech-pack model's raw output (log-probabilities of its 1024 sub-word tokens every
>   80 ms) is read with ONNX Runtime (sherpa-onnx returns only text). From ONE model pass per word: the text (greedy CTC,
>   the same text as before) and, for the target, its twins/contrast words and the written word, a RAW relative score for
>   each word (CTC forced choice: decided by the sounds, no language model, no hint; normalised so the candidate group
>   sums to 1). These scores are NOT calibrated probabilities: 0.8 does not mean "right 80 % of the time". Kotlin port verified
>   against the Python reference on the real model (ParakeetScorerTest).
> - Judge rules with raw audio scores (pronounce.js, same in Free Play, Worlds, Duel and the server replay; cut-offs
>   chosen by hand on synthetic speech only, tuned and measured on the same clips, not validated on real speech):
>   text = target -> Perfect only if audio p >= 0.8 (Close 0.5-0.8, "not sure" below);
>   text = twin/contrast -> Wrong only if audio p(twin) >= 0.98, else "not sure";
>   garbled text -> Close if audio p(target) >= 0.9. V/F is left to the text rules (audio near chance on synthetic speech).
>   Without audio scores (phone recogniser, browser, older app) the rules are unchanged.
> - Duel logs keep only `{w, p}` raw audio scores; an older app's `{w, s}` referee scores are dropped (no evidence).
> - Speech check: "Save recordings to Downloads" for the real-speech benchmark (see "Speech check export" below).
>
> Synthetic speech (Piper LibriTTS-R, 24 speakers, 432 pair clips; pipeline validation, NOT real accuracy), Twins rules:
> correct speech scored 31.5 % -> 55.1 %; correct speech Wrong 0 % -> 1.4 %; twin said and caught 0 % -> 20.8 %;
> twin said and scored 5.6 % -> 7.9 % (Perfect 5.6 % -> 4.2 %; "tree" as Perfect 9 -> 6 of 24).
> Known limit: the forced choice comes from the same model as the text, so when the model hears "three" for "tree" both
> agree; only real recordings can show how often that happens with a learner's voice.
>
> **Speech check export (schema 1).** Every Speech check attempt with the offline engine is labelled BEFORE the
> microphone opens (run id, attempt id, item, target, rival, the word to say, role target/rival/other, take
> first/retry, retry cause, chosen mic condition). The app stores that label with the recording itself
> (`<recId>.pcm` + `<recId>.jsonl`, private app storage): a "capture" line (session id, sample rate, samples, duration,
> mic route, speech ms, peak, speech/noise dB, SNR), an "analysis" line per engine pass (transcript, rawScores
> `[{w, score}]`, engine mode, timings, outcome) and a "judgement" line from the page (verdict, rule behind it, text/audio
> evidence, engine sada / phone-replay, kind live / recheck). The export zip holds `manifest.json` (one entry per WAV
> naming its `.jsonl`, or `null` + status "missing"), `recordings/<recId>.wav` + `.jsonl`, `results.json` (the page's
> runs, including phone live second takes, which have no audio) and `README.txt`. Recordings made before this format have
> no metadata and are reported as missing, never matched to an attempt afterwards. Nothing is uploaded.
> Benchmark: `python3 android-poc/scripts/bench_recordings.py EXPORT.zip [more.zip] [--split-by run|attempt]
> [--model MODEL_DIR]`: checks every WAV's metadata (complete / incomplete / ambiguous / missing), reports the phone's
> recorded verdicts (targets right / Wrong / not sure; rivals caught / accepted as Perfect or Close / not sure) overall, by
> contrast (p/b, v/f, th), by word and by condition, on a development and an evaluation set kept apart by a stable hash
> (thresholds may only ever be tuned on the development set).
>
> **Judge, 9 Dec 2026 (log-likelihood evidence).** The engine now sends each word's log-likelihood `ll` next to its
> share `p` (`ParakeetScorer.scores`, Duel logs keep it). The judge (pronounce.js) compares two words at a time:
> the target against pair words chosen BEFORE listening (twin, one-sound contrasts): Wrong at 50x (3.9, the old 0.98
> two-word level), Perfect only with a 100x margin (4.6; real "tree" takes scored +3.1..+3.4 for "three"); and the
> target against the word the engine wrote when that word is not a pair word (the engine's own best guess, which beats
> the target by construction, the old "circular" evidence): Wrong only at 400x (6), a near real word ("vain", "sheep")
> is not credited beyond 12x (2.5), garbled text is credited Close within 20x (3). V/F is judged by the audio (it
> separated on real recordings). Phone recogniser: when its top guess is the twin, a lower guess of the target is not
> credit any more ("tree, three" was Close); Wrong then needs confidence >= 0.8. Older apps' share-only scores still
> work (ln of the share ratio). Cut-offs chosen on development runs A (18:00) and C (19:54) and the morning's three
> confirmed errors; evaluated once on run B (18:54), which had been read in the 8 Dec diagnostic before it was set
> aside, so it is not perfectly blind. Results (reference engine, confirmed answers, old -> new rules, same evidence):
> development: target words 53: Perfect 36 -> 34, Close 9 -> 12, Wrong 2 -> 4, not sure 6 -> 3; other words 20:
> caught 8 -> 18, Perfect 2 -> 0, Close 0 -> 2, not sure 10 -> 0. Evaluation (B): target words 27: Perfect 17 -> 16,
> Close 5 -> 5, Wrong 2 -> 4, not sure 3 -> 2; other words 10: caught 2 -> 9, Perfect 1 -> 0, Close 0 -> 1, not sure
> 7 -> 0. The extra Wrongs on B are thank and thick written "Sink." (thank lost to "sank" by 6.0, thick to "sick" by
> 3.9): Parakeet heard an s; the acoustic evidence is mixed. Not verified on the phone.
>
> **Speech check flow (8 Dec 2026, after the 13:52 export).** That export showed (1) the phone's recogniser failed
> 108/108 live takes (error 7) because Sada's microphone stays open 8 s after a take (RushMic IDLE_MS) and Android gives
> concurrent captures silence; (2) the 400 ms pre-roll put audio from before the take (the recogniser's end beep, taps)
> into recordings, where it triggered "speech" and false "Nothing heard" retries (4 of 5 junk takes); (3) rival cards
> said "The word on screen is <target>" while the big word was the word to say. Now:
> - The run is `src/lib/speechCheckFlow.js`, a state machine tested end to end with a fake phone
>   (`tests/speechCheckFlow.test.mjs`); SpeechCheck.jsx only draws it.
> - Parakeet takes: `preRoll: false` (only audio from after the take started) and `speechGate: true`: when a sound
>   ends, `SpeechGate.kt` decides speech vs non-speech (YIN voicing at a voice pitch on the signal low-passed at 900 Hz,
>   not tonal, at speaking loudness); a non-speech sound is dropped and the take keeps listening (up to 3, then "no
>   speech"), reported as an `ignored` event and as `ignoredSounds` on the recording. On the 79 real recordings of the two
>   8 Dec exports: 74/74 words accepted, 5/5 non-speech takes refused. "Say it now" appears on the engine's `ready`.
> - After each Parakeet result a review names that recording ("Card 3 · this recording: Parakeet heard ...") with the
>   ground-truth question; an answer or 5 s moves on; the question is never on screen while another take records.
> - The phone's recogniser is optional ("Also test the phone's recogniser", off by default): ONE live take per card
>   after the review, never repeated, not recorded. RushHub closes Sada's microphone before it starts and reports
>   `sadaMic: closed|open` on that attempt. The same-recording replay is no longer part of the run (it never returned
>   text on the test phone); it is still used to judge kept recordings again with the offline engine.
> - Rival cards: "Say the word on screen. This card checks that Sada notices "bull" when the lesson word is "pull"."
> Not verified on the phone yet.
>
> **Ground truth (8 Dec 2026).** After each offline-engine attempt that has a recording and a transcript, Speech check
> offers an optional "What did you actually say?" row: *I said "<word>"* / *Something else* (type it) / *Not sure*. It
> never pauses the run; every recorded attempt of the latest run can also be answered or corrected later on the results
> screen. The answer is stored as a `truth` line in that recording's own `.jsonl` (`kind: ground-truth`,
> `source: user`, `status` as-asked / other / unknown, `said` = the requested word, the typed word, or `null`,
> `attemptId`, `recId`); a correction is a newer line and the latest valid one counts. It is also kept on the attempt in
> `results.json`. Skipped, cancelled, unrecorded and no-transcript attempts are never asked. Nothing in the judge, the
> scores or the games reads it. Recordings without an answer have no ground truth, and the requested word is never used
> as one. `bench_recordings.py` reports recognition (exact / same sound / different / no transcript) and judgement
> (appropriate / inappropriate / not judged) on confirmed answers only, counts "not sure" and unanswered separately, and
> takes `--truth FILE.json` for answers given outside the app (an answer in the export wins over the file).


> **December 2026, second update: the Sada speech engine.** On the Android app, Speaking Rush can now listen with an
> offline engine instead of the phone's recogniser. See "The Sada speech engine" below. The text judge described
> after it is still used for every result (from either engine), unchanged.

## The Sada speech engine (Android, offline)

```
phone microphone (preferred even with earbuds connected), 16 kHz, open between words, 400 ms kept before each session
  -> WordEndpointer (dsp/WordEndpointer.java): finds the word; keeps 300 ms before it, ends 420 ms after it
  -> Parakeet TDT-CTC 110M int8 (speech pack, sherpa-onnx OfflineRecognizer): writes what it hears, no language model
  -> acoustic referee (keyword model already in the app): scores the same audio for the target and its twins
     (pull / bull, pen / ben, three / tree ...), = the model's probability for each word
  -> the shared judge (pronounce.js) with { acoustic, snr }: unchanged rules + two settling rules (below)
```

Why each part:
| Problem reported on the Infinix X6837 | Likely cause (from how these parts work; to be confirmed with Speech check data) | What the engine does |
|---|---|---|
| "egg", "pen" said right several times, no result / error 7 | the phone recogniser returns "no match" for very short words, cuts the start when you speak right after the beep, and waits for more speech | Sada's own microphone stays open, keeps 300-400 ms before speech starts, ends 420 ms after the word; a recording with speech always gets a transcription |
| "Ben", "Jane", "Zane" for pen / pin | the phone recogniser's language model prefers frequent words and names for a short unclear sound | Parakeet has no language model on top: it writes the sounds it hears |
| worse with HOCO earbuds | a Bluetooth earbud microphone works through the phone-call link (8-16 kHz, compressed): /p/-/b/, /f/-/v/, /θ/-/s/ lose the very cues that separate them | the engine records from the phone's microphone even when earbuds are connected (the earbuds still play the sound) |
| pull heard as "bull" | the learner's /p/ without a puff of air (common for Arabic speakers) really sounds like /b/ to an English model, OR the recogniser guessed | the referee scores the audio for both words; a Wrong needs two engines to agree, a disagreement is "not sure" |

Judge rules added (pronounce.js):
- referee prefers the twin by >= 0.15 -> confirms the mistake (Wrong); prefers the target by >= 0.15 -> "not sure", no penalty;
  closer than that -> the text rules decide as before. The referee never turns a non-match into points.
- speech less than 6 dB above the room noise -> a would-be Wrong becomes "Too noisy to be sure".
- Duel logs carry the audio scores and the noise level, so the server replays the same verdict (cleanLog/logProblem).

Engine selection: speech pack installed and "on" -> Sada engine for Free Play, all Worlds stages and Duel; otherwise
(or if the model fails to load) the phone's recogniser, exactly as before. The browser version is unchanged.

### The speech pack
- Model: sherpa-onnx-nemo-parakeet_tdt_ctc_110m-en-36000-int8 (NVIDIA Parakeet TDT-CTC 110M, English, int8).
  Download about 110-125 MB (the exact size is in the APK and shown before downloading); about 126 MB on the phone.
- Not in the APK: downloaded once from sherpa-onnx's GitHub release when the learner taps Download (Free Play intro or
  Speech check). Kept in the app's private storage, so it survives app updates; Delete frees the space.
- Integrity: the APK build downloads the same archive and records the archive's and each file's SHA-256 in
  `assets/speechpack/manifest.properties`; the phone installs only if all hashes and sizes match (SpeechPackCore.kt,
  unit-tested on real archives: damaged, changed, missing, oversized, path-escaping and cancelled downloads).
- Free-space check before downloading, progress, Cancel, Try again, clear messages for no internet / slow connection.
- The build also loads the model with the pinned sherpa-onnx and transcribes its sample recordings (speechpack_check.py):
  the build fails if the model can't be used.

### Engines considered
| Option | Size | Decision |
|---|---|---|
| Phone recogniser (Google, on-device or online) | 0 | kept as fallback; the source of the name/no-match/earbud problems |
| Parakeet TDT-CTC 110M int8 (sherpa-onnx) | ~126 MB | **chosen**: strong recent English model, CTC output without a language model, runs offline via the sherpa-onnx library already in the app |
| NeMo Conformer-CTC small int8 | 44 MB | rejected as primary: much smaller training set and model; worth trying only if the phone is too slow for Parakeet |
| Whisper tiny/base, Moonshine | 40-200 MB | rejected: encoder-decoder models with a strong built-in language model (they "complete" short words into likely ones, the same failure as the names); Whisper also pads every clip to 30 s (slow on short words) |
| wav2vec2 phoneme models (true phoneme recognition) | 300 MB-1.2 GB | rejected for now: too large, and sherpa-onnx exposes no per-phoneme scores; the referee gives target-vs-twin scores from audio instead |
| Cloud pronunciation APIs | 0 | not allowed (paid, audio leaves the phone) |

### Measuring it
- **On the phone (real speech): Speech check.** With the pack installed each card is heard once and judged three ways
  on the same recording: Before (phone recogniser + old judge), Phone (phone recogniser + current judge), Sada.
  The phone recogniser receives the stored recording through Android 13's audio-source option; if the phone refuses,
  it gets a second live take (marked in the results). 37 cards: egg, pull/bull, pack/back, pin/bin, pen/Ben, van/fan,
  view/few, three/tree, thank/tank, thick/sick (each pair also said wrong on purpose), short words, long words, phrases.
  Recordings stay in the app; "Judge recordings again" re-runs them after an update (reproducible).
- **In the build (synthetic voices): rush_engine_check.py**, informational, in the "Offline keyword check" step log:
  4 espeak-ng voices say every pair both ways, short words and phrases; prints transcription accuracy, how often the
  referee prefers the right word, and timing. Robotic voices are not learners: this proves the engine works end to end
  on real audio, not how well it understands an Arabic speaker.


## The shared text judge (first update)

One recognition pipeline and one judge are used by every Speaking Rush mode: Free Play, all 30 Worlds stages
(Learn, Sound, Twins, Recall, Phrases, Review, Speed, Boss) and Duel (phones and the server replay).
(The "say it aloud" card in Practice is a different feature and was not changed.)

```
microphone -> phone recogniser (Android SpeechRecognizer / Chrome Web Speech)       no target hints, en-US, 5 guesses
           -> session gate (src/lib/rushVoice.js)                                   one session at a time, stale/duplicate events dropped, watchdog
           -> judge (src/lib/pronounce.js, via judge() in rush.js)                  phonemes + practised contrasts + evidence
           -> game rules (rush.js applySpeech / worlds.js applyStage / battle.js replayDuel)   unchanged scoring
```

## Root causes found (December 2026 audit)

Judging (all modes; reproduced in `tests/recognition.test.mjs` and the benchmark):
1. **Digits were Wrong.** Recognisers write numbers as digits: "3" for *three*, "5", "7", "1000", "6th". These are game words; each cost −30.
2. **Homophones and spelling variants were only Close or Wrong**: "Penn" for *pen*, "T" for *tea* (Free Play), "I am hungry" for *I'm hungry*, "come for table".
3. **Any match among the 5 guesses was accepted**, even behind an unrelated first guess ("banana, …, street" for *street*): false acceptance.
4. **One unreliable guess was treated as proof of a mistake.** For short isolated words the recogniser often returns a single unconfident guess, frequently a name ("Ben", "Matt", "Kevin"). It cost −30, although text alone can't show what was said.
5. **Unknown confidence = full confidence.** Android often returns no usable confidence; then every non-match was Wrong. Fillers ("um", "hmm") were Wrong.
6. **Plurals** added by the recogniser ("vegetables", "environments") were Wrong.

Pipeline:
7. **Stale and duplicate events.** Native events carried no session id and one SpeechRecognizer object was reused, so a late callback of a cancelled session (or an error after a result) could be taken as the answer to the next word.
8. **No timeout.** A recogniser that never answered left the game waiting ("Checking…") with no recovery.

Not a cause: the recogniser is NOT given the target words as hints (checked in `RushListener.kt` and `rushVoice.js`).

The deeper limit: the phone recogniser returns **words, not sounds**. When it hears an unaspirated /p/ (very common for Arabic speakers, and exactly what the P/B stages teach) it writes "bull"; when it has little context it picks a frequent word or a name. Text cannot always separate "the learner said B" from "the recogniser guessed". The new judge therefore uses all the evidence it has and only penalises when the evidence is strong.

## How the new judge decides

Every guess is converted to phonemes (`src/lib/lexicon.js`: hand-checked pronunciations for all 241 game words plus
typical recogniser substitutes; numbers, contractions and plural/-ed/-ing forms are derived; anything else uses
letter-to-sound rules and is never trusted to prove a match) and aligned with the target:

| Relation | Example | Verdict |
|---|---|---|
| same sounds | pen / "Penn", three / "3", I'm hungry / "I am hungry" | Perfect (Close if the recogniser says it is unsure, < 0.5) |
| one vowel off, or plural -s | ship / "sheep", vegetable / "vegetables" | Close |
| phrase with a little word cut off | "proud of you" for *I'm proud of you* | Close |
| target is a lower guess, top guess is a similar word | "Ben, pen" | Close |
| target is a lower guess behind an unrelated word | "banana, …, street" | not accepted |
| practised contrast (P/B, V/F, TH) or the twin, strong evidence | "bull, Bull, bowl" (several guesses agree) or confidence ≥ 0.7 | Wrong |
| same, weak evidence | a single "bull" with no confidence | Not sure: no points, no penalty, "say it again" |
| unrelated word, strong evidence | "hello, Hello" (two guesses agree) or confident (≥ 0.75 for words of ≤ 3 sounds, ≥ 0.4 otherwise) | Wrong |
| unrelated word, weak evidence / a name | "Kevin" | Not sure |
| nothing, filler, very low confidence (< 0.4) | "", "um" | Not sure |

Twins keep the workbook rule per pair (Wrong, or Close for leave/leaf-type pairs). A Wrong answer is counted against
the word it sounds like (*pen* for "Ben"), otherwise the word closest to the ground, in all modes.
Recogniser errors (network, audio, server, timeout, busy, permission) are never pronunciation mistakes: they never
reach the judge.

## Engines considered

| Option | Decision | Why |
|---|---|---|
| Android SpeechRecognizer / Chrome Web Speech, no hints (current) | **kept** | free, on every phone, open vocabulary (needed for Free Play with the learner's own words), already tested on the device |
| Same, with target hints (`EXTRA_BIASING_STRINGS`, Android 13+) | rejected | pushes the recogniser towards the expected word: more acceptance, less truth |
| `EXTRA_PREFER_OFFLINE` / on-device recogniser only | not now | removes the network dependency but quality for single words varies per phone; can be measured with the Speech check before switching |
| sherpa-onnx keyword spotter already in the APK (3.3M model) as a forced choice target vs twin | rejected for now | the microphone is held by SpeechRecognizer (two recorders at once are unreliable on Android); keyword spotting is weakest on one-syllable words; it can't be validated without recordings |
| Phoneme-recognition model on the phone (audio -> phonemes, true pronunciation scoring) | **the real next step, needs approval** | the only option that judges sounds instead of words; adds a model of tens of MB to the APK and native audio capture; worth it only if the Speech check shows text judging is not enough |
| Cloud pronunciation-assessment APIs | not proposed | paid, external, needs keys |

## Measured comparison (SIMULATED recogniser output)

`node scripts/recognition-benchmark.mjs` on `tests/fixtures/recognition-corpus.mjs` (95 cases: P/B, V/F, TH, short
words, similar words, phrases, digits, homophones, names, unrelated words, noise, and 4 cases that no text rule can
get right). These numbers check the logic on known inputs; they are NOT real-world accuracy.

| | Before | After |
|---|---|---|
| Correct speech that scores | 89.1% | 96.4% |
| Correct speech punished (Wrong) | 10.9% | 3.6% |
| Wrong speech that scores (false acceptance) | 14.8% | 0% |
| Wrong speech caught | 85.2% | 92.6% |
| Twins: right decision | 89.3% | 92.9% |
| Short words: right decision | 90.4% | 92.3% |
| Unverifiable single guess punished | 100% | 0% |
| Noise punished | 33.3% | 0% |

The remaining errors are the designed-in limits: correct speech the recogniser confidently writes as the twin is
still Wrong, and a real mistake that comes back as one unconfident guess is now "not sure" instead of Wrong.

## Real-speech measurement: the Speech check

Free Play intro -> "Speech check". 30 cards (P/B, V/F, TH twins, short words, ship/seat, two phrases, two long words,
and 6 cards where you say the twin or another word ON PURPOSE). For every card the phone's raw output (5 guesses,
confidence, waiting time) is stored on the phone and judged by the current judge and by the judge as it was before
(`src/lib/judgeLegacy.js`, frozen). "Copy all results" gives a JSON with every raw result.

### Device test plan (Infinix Hot 40 Pro, Android 13)

1. Install the new APK. Quiet room, phone ~30 cm away, normal speaking volume.
2. Speech check with **Phone microphone**. Then again with the **earbuds** connected (choose "Earbuds").
3. Once more on mobile data and once on Wi-Fi (the phone's recogniser may use the network).
4. Copy all results and send them. Expected: "Said the other word → scored" stays near 0%; "Said right → Wrong" lower than "Before".
5. Play Worlds 1 stage 5 (Twins P/B) and Free Play normally. Watch for: "Not sure… say it again" appearing too often
   (it should be occasional), any Wrong after a cough or silence (should never happen), the game freezing on "Checking…"
   (it should recover within 6 seconds).
6. Difficult pairs to say on purpose in the games: pull/bull, pack/back, pin/bin, van/fan, view/few, three/tree,
   thank/tank, thick/sick. Expected: saying the twin clearly is Wrong; saying the target clearly is Perfect.

## Judge v3 (11 Dec 2026): accent variants, phrases, every spelling

What was wrong with v2 (measured on the real exports of 8-9 Dec 2026):
- Audio scores were only computed for single words, and only against REAL words one practised sound away (from the
  lexicon). Most typical Arabic-speaker mistakes are not real words ("fife", "mab", "shib", "broud", "fegetable"), and
  15 of the 37 Speech check cards (five, month, map, ship, egg, tea, bus, go, seat, the phrases and long words) had no
  audio comparison at all. On those cards a mistake the recogniser "corrected" into the target word ("Five." for fife)
  could only be judged by the text: 8 of 22 deliberate imitation errors (9 Dec R4/R5) got Perfect.
- The engine's word score summed over the 6 shortest ways to write a word with the model's pieces. For phrases and
  longer words that could miss the spelling the model really uses ("proud" = `▁p rou d`), so a near spelling scored as
  a far better fit. Single words were not affected (the new sum gives identical numbers on them).
- Homophones and letter names outside the small lexicon ("too", "write", "sea") were only spelling guesses, so a
  correctly said "two" written "too" could not be Perfect.
- The phone keeps at most 120 recordings; a test export lost 18 WAVs. The Duel log kept only 8 audio scores.

What v3 does:
- `accentVariants(target)`: the target written with the typical substitutions (p->b, v->f, th->t/s, voiced th->d/z),
  only where the letters really spell that sound; for phrases, one content word at a time. Chosen before listening,
  so they are fair pair words: the existing pair rules (Wrong at -3.9, Perfect needs +4.6) apply to them unchanged.
- Groups of up to 8 words per target (6 targets), phrases scored whole (`ParakeetScorer.graphLogProb`: an exact CTC
  pass over every piece spelling, spaces as word starts). Duel logs keep up to 48 scores (`AC_MAX`).
- About 130 hand-checked homophones and letter names in the lexicon (two/too/to, sea/see/C, buy/by/bye, right/write...).
- The phone keeps up to 500 recordings (about 20 MB).
- Not done, on evidence: slowed audio. Pitch-preserving copies at 0.85x and 0.70x were scored on the development
  recordings: genuine words transcribed exactly 58/96 (1.0x), 57/96, 50/96; target-vs-variant separation (AUC) 0.917,
  0.904, 0.895; combining 1.0x with 0.85x did not separate better (0.912), and requiring both to agree removed two
  Wrongs on real attempts at the cost of two missed mistakes and a second model pass on the phone.

Evaluation (offline replay of the phone's recordings with the same model and scoring code; development = runs A, C,
R1, R2, R4 and the 8 Dec morning labels; held-out = B, D, R3, R5, not used for any choice; see the delivery report):
held-out human, v2 -> v3: deliberate/contrast mistakes caught 31/44 -> 34/44, mistakes given Perfect 5/44 -> 3/44,
real attempts marked Wrong 9/79 -> 11/79. Synthetic (ChatGPT voice) unchanged: 19/20 caught, 2/52 real attempts Wrong.

## Judge v3.1 (11 Dec 2026): the recogniser's own word never decides a Wrong

On 11 Dec the speaker said every lesson word correctly (3 runs, 81 attempts) and 8 were Wrong. Five of them came from
one rule: another word "explains the recording far better" ("Then" for van, "Tall."/"Cool." for pull, "Visible." for
vegetable). Measurements on the WAVs found no mispronunciation behind them (pull had a normal English puff of air,
the th of think/thick was as quiet as a real th, far from the speaker's s). That word is the recogniser's own best
guess, so it beats the target by construction. v3.1 gives Unclear there; a Wrong now needs a pair word chosen before
listening (the twin, a contrast word or an accent variant) that clearly beats the target and is a fair reading.

Measured (v3 -> v3.1; nothing was tuned, the rule was removed):
- 11 Dec, 3 runs (phone evidence): correct lesson words Wrong 8/81 -> 3/81; rival words told apart 27/30 -> 23/30,
  none accepted as the lesson word.
- 11 Dec, 2 airplane-mode runs (not looked at before the change): Wrong 3/54 -> 0/54; rivals 17/20 -> 14/20.
- Held-out runs B, D, R3, R5 (offline replay): Wrong on real attempts 9/79 -> 5/79; mistakes caught 31/44 -> 24/44;
  mistakes given Perfect 5/44 -> 3/44.
- ChatGPT voice (synthetic): Wrong 2/52 -> 0/52; mistakes caught 19/20 -> 16/20.
The cost: a rival or mistake that the recogniser writes as some unrelated word ("Bom." for bull, "Truly." for tree,
"banana") is now Unclear instead of Wrong. It is never accepted as the lesson word.

The phone's own recogniser (SpeechRecognizer) on this phone works only online: in airplane mode all 37 takes ended
with error 13 (no offline English pack) or 2 (network). Its good 11 Dec results came with the internet on.

## Files

- `src/lib/pronounce.js` the judge · `src/lib/lexicon.js` pronunciations · `src/lib/judgeLegacy.js` frozen old judge
- `src/lib/rushVoice.js` sessions, stale/duplicate filtering, watchdog
- `src/lib/speechCheck.js` metrics + Speech check card list · `src/screens/SpeechCheck.jsx` the on-phone check
- `android-poc/.../RushListener.kt` one recogniser per session, events stamped with the session id
- `android-poc/.../WebActivity.kt` `rushStartSession(sid)` (the old `rushStart()` is kept)
- tests: `tests/recognition.test.mjs`, `tests/fixtures/recognition-corpus.mjs`, `scripts/recognition-benchmark.mjs`
