"""Informational CI benchmark of the Sada speech engine on SYNTHETIC speech (espeak-ng voices): pipeline check only.

Runs the same model and the same computation as the phone (RushEngine.kt / ParakeetScorer.kt): one pass of the
speech-pack model gives the text and the raw relative audio score of the target vs its twin (CTC forced choice). Robotic voices are not learners: this checks that the engine works end to end on real audio and how
well it separates the game's minimal pairs on clean speech. It is NOT a measure of accuracy on a learner's voice
(use the Speech check on the phone for that).
"""
import os, re, subprocess, sys, tempfile, time, wave
import numpy as np

SPD = os.environ.get("SPEECHPACK_DIR")
if not SPD:
    print("speech pack not prepared in this build: skipping"); sys.exit(0)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from parakeet_scorer import Parakeet, choice  # the same computation as the app (ParakeetScorer.kt)
asr = Parakeet(SPD)

def speech(text, voice, speed):
    with tempfile.TemporaryDirectory() as d:
        p = os.path.join(d, "a.wav")
        subprocess.run(["espeak-ng", "-v", voice, "-s", str(speed), "-w", p, text], check=True, capture_output=True)
        with wave.open(p) as w:
            sr, x = w.getframerate(), np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768
    n = int(len(x) * 16000 / sr)
    return np.interp(np.linspace(0, len(x) - 1, n), np.arange(len(x)), x).astype(np.float32)

def analyse(x):
    t0 = time.time()
    lp = asr.logprobs(np.concatenate([np.zeros(1600, np.float32), x, np.zeros(3200, np.float32)]))
    return lp, asr.greedy(lp), (time.time() - t0) * 1000

norm = lambda s: re.sub(r"\s+", " ", re.sub(r"[^a-z' ]", " ", s.lower())).strip()

PAIRS = [("pull", "bull"), ("pack", "back"), ("pin", "bin"), ("pen", "ben"), ("van", "fan"), ("view", "few"),
         ("three", "tree"), ("thank", "tank"), ("thick", "sick"), ("park", "bark"), ("very", "fairy")]
SHORT = ["egg", "cup", "bus", "tea", "go", "fish", "map", "sit", "seat", "shy", "pop", "five"]
LONG = ["vegetable", "comfortable", "pronunciation", "environment", "i'm proud of you", "don't worry", "a piece of cake"]
VOICES = [("en-us", 150), ("en-gb", 150), ("en-us+f3", 170), ("en-us+m7", 130)]

rows = []
for target, twin in PAIRS:
    for said in (target, twin):
        for v, sp in VOICES:
            lp, text, ms = analyse(speech(said, v, sp))
            post, _ = choice(asr, lp, [target, twin])
            st, so = post[target], post[twin]
            pref = "twin" if so >= 0.8 else "target" if st >= 0.8 else "tie"
            rows.append(dict(kind="pair", target=target, twin=twin, said=said, voice=v, text=text, ms=ms, st=st, so=so, pref=pref))
for w in SHORT + LONG:
    for v, sp in VOICES:
        lp, text, ms = analyse(speech(w, v, sp))
        rows.append(dict(kind="short" if w in SHORT else "long", target=w, said=w, voice=v, text=text, ms=ms))

def pct(a, b): return f"{100 * a / b:5.1f}%" if b else "  -  "
print("\n== Sada speech engine on synthetic speech (espeak-ng, 4 voices) ==")
for r in rows:
    if r["kind"] == "pair":
        print(f"{r['target']:>6}/{r['twin']:<6} said {r['said']:<6} {r['voice']:<9} asr={r['text']!r:<14} target={r['st']:.2f} twin={r['so']:.2f} -> {r['pref']}")
    else:
        print(f"{r['kind']:>6} {r['target']!r:<20} {r['voice']:<9} asr={r['text']!r}")
pairs = [r for r in rows if r["kind"] == "pair"]
ok_t = [r for r in pairs if r["said"] == r["target"]]; ok_w = [r for r in pairs if r["said"] == r["twin"]]
asr_right = lambda r: norm(r["text"]) == r["said"]
print("\nTranscription (speech pack):")
print(f"  minimal pairs, target said      : {pct(sum(asr_right(r) for r in ok_t), len(ok_t))} written exactly")
print(f"  minimal pairs, twin said        : {pct(sum(asr_right(r) for r in ok_w), len(ok_w))} written exactly (the twin)")
print(f"  ... twin said but target written: {pct(sum(norm(r['text']) == r['target'] for r in ok_w), len(ok_w))} (would be a false acceptance)")
sh = [r for r in rows if r["kind"] == "short"]; lg = [r for r in rows if r["kind"] == "long"]
print(f"  short words                     : {pct(sum(norm(r['text']) == norm(r['target']) for r in sh), len(sh))} exact")
print(f"  longer words and phrases        : {pct(sum(norm(r['text']).replace(' ', '') == norm(r['target']).replace(' ', '') for r in lg), len(lg))} exact")
print("Audio forced choice (speech model, target vs twin, decided at p >= 0.8):")
print(f"  target said -> prefers target   : {pct(sum(r['pref'] == 'target' for r in ok_t), len(ok_t))}   (prefers twin: {pct(sum(r['pref'] == 'twin' for r in ok_t), len(ok_t))})")
print(f"  twin said   -> prefers twin     : {pct(sum(r['pref'] == 'twin' for r in ok_w), len(ok_w))}   (prefers target: {pct(sum(r['pref'] == 'target' for r in ok_w), len(ok_w))})")
ms = sorted(r["ms"] for r in rows)
print(f"Transcription time per clip (build machine CPU, 2 threads): median {ms[len(ms) // 2]:.0f} ms")
