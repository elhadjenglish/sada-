"""Informational CI benchmark of the Sada speech engine on SYNTHETIC speech (espeak-ng voices).

Runs the same models and the same algorithms as the phone (RushEngine.kt): the speech-pack model transcribes each
clip, and the keyword model scores the clip against the target and its twin (highest threshold at which the word is
still detected). Robotic voices are not learners: this checks that the engine works end to end on real audio and how
well it separates the game's minimal pairs on clean speech. It is NOT a measure of accuracy on a learner's voice
(use the Speech check on the phone for that).
"""
import os, re, subprocess, sys, tempfile, time, wave
import numpy as np
import sherpa_onnx

SPD = os.environ.get("SPEECHPACK_DIR")
M = os.environ.get("MODEL_DIR")
RK = os.environ.get("RUSH_KEYWORDS")
if not (SPD and M and RK):
    print("speech pack / referee words not prepared in this build: skipping"); sys.exit(0)

asr = sherpa_onnx.OfflineRecognizer.from_nemo_ctc(model=f"{SPD}/model.int8.onnx", tokens=f"{SPD}/tokens.txt", num_threads=2, decoding_method="greedy_search")
kws = sherpa_onnx.KeywordSpotter(
    tokens=f"{M}/tokens.txt",
    encoder=f"{M}/encoder-epoch-12-avg-2-chunk-16-left-64.onnx",
    decoder=f"{M}/decoder-epoch-12-avg-2-chunk-16-left-64.onnx",
    joiner=f"{M}/joiner-epoch-12-avg-2-chunk-16-left-64.onnx",
    num_threads=1, keywords_file=RK, provider="cpu",
)
TOK = {}
for line in open(RK, encoding="utf-8"):
    p = line.split()
    at = next((i for i, q in enumerate(p) if q.startswith("@")), -1)
    if at > 0:
        TOK[p[at][1:].lower()] = " ".join(q for q in p[:at] if q[0] not in ":#")

def speech(text, voice, speed):
    with tempfile.TemporaryDirectory() as d:
        p = os.path.join(d, "a.wav")
        subprocess.run(["espeak-ng", "-v", voice, "-s", str(speed), "-w", p, text], check=True, capture_output=True)
        with wave.open(p) as w:
            sr, x = w.getframerate(), np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768
    n = int(len(x) * 16000 / sr)
    return np.interp(np.linspace(0, len(x) - 1, n), np.arange(len(x)), x).astype(np.float32)

def transcribe(x):
    s = asr.create_stream()
    s.accept_waveform(16000, np.concatenate([np.zeros(1600, np.float32), x, np.zeros(3200, np.float32)]))
    t0 = time.time(); asr.decode_stream(s)
    return s.result.text.strip(), (time.time() - t0) * 1000

def found(x, word, th):
    s = kws.create_stream(f"{TOK[word]} :1.5 #{th:.3f} @{word}")
    audio = np.concatenate([np.zeros(4800, np.float32), x, np.zeros(8000, np.float32)])
    for i in range(0, len(audio), 1600):
        s.accept_waveform(16000, audio[i:i + 1600])
        while kws.is_ready(s):
            kws.decode_stream(s)
            if kws.get_result(s):
                return True
    return False

def prob(x, word):
    """Same binary search as RushEngine.probability()."""
    if word not in TOK:
        return -1.0
    lo, hi = 0.02, 0.95
    if not found(x, word, lo):
        return 0.0
    for _ in range(5):
        mid = (lo + hi) / 2
        lo, hi = (mid, hi) if found(x, word, mid) else (lo, mid)
    return round(lo, 3)

norm = lambda s: re.sub(r"\s+", " ", re.sub(r"[^a-z' ]", " ", s.lower())).strip()
MARGIN = 0.15  # pronounce.js AC_MARGIN

PAIRS = [("pull", "bull"), ("pack", "back"), ("pin", "bin"), ("pen", "ben"), ("van", "fan"), ("view", "few"),
         ("three", "tree"), ("thank", "tank"), ("thick", "sick"), ("park", "bark"), ("very", "fairy")]
SHORT = ["egg", "cup", "bus", "tea", "go", "fish", "map", "sit", "seat", "shy", "pop", "five"]
LONG = ["vegetable", "comfortable", "pronunciation", "environment", "i'm proud of you", "don't worry", "a piece of cake"]
VOICES = [("en-us", 150), ("en-gb", 150), ("en-us+f3", 170), ("en-us+m7", 130)]

rows = []
for target, twin in PAIRS:
    for said in (target, twin):
        for v, sp in VOICES:
            x = speech(said, v, sp)
            text, ms = transcribe(x)
            st, so = prob(x, target), prob(x, twin)
            pref = None if st < 0 or so < 0 else ("twin" if so - st >= MARGIN else "target" if st - so >= MARGIN else "tie")
            rows.append(dict(kind="pair", target=target, twin=twin, said=said, voice=v, text=text, ms=ms, st=st, so=so, pref=pref))
for w in SHORT + LONG:
    for v, sp in VOICES:
        text, ms = transcribe(speech(w, v, sp))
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
print("Acoustic referee (keyword model, target vs twin):")
print(f"  target said -> prefers target   : {pct(sum(r['pref'] == 'target' for r in ok_t), len(ok_t))}   (prefers twin: {pct(sum(r['pref'] == 'twin' for r in ok_t), len(ok_t))})")
print(f"  twin said   -> prefers twin     : {pct(sum(r['pref'] == 'twin' for r in ok_w), len(ok_w))}   (prefers target: {pct(sum(r['pref'] == 'target' for r in ok_w), len(ok_w))})")
ms = sorted(r["ms"] for r in rows)
print(f"Transcription time per clip (build machine CPU, 2 threads): median {ms[len(ms) // 2]:.0f} ms")
