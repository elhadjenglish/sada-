"""Build check: the speech-pack model loads with the pinned sherpa-onnx and transcribes its own sample recordings.
Fails the build if it can't (then the phone could not use it either)."""
import glob, os, sys, time, wave
import numpy as np
import sherpa_onnx

d = sys.argv[1]
t0 = time.time()
rec = sherpa_onnx.OfflineRecognizer.from_nemo_ctc(model=f"{d}/model.int8.onnx", tokens=f"{d}/tokens.txt", num_threads=2, decoding_method="greedy_search")
print(f"loaded in {time.time() - t0:.1f} s")
wavs = sorted(glob.glob(f"{d}/test_wavs/*.wav"))
if not wavs:
    print("no sample recordings in the pack; load check only")
ok = 0
for p in wavs[:3]:
    with wave.open(p) as w:
        sr = w.getframerate(); x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768
    s = rec.create_stream(); s.accept_waveform(sr, x)
    t0 = time.time(); rec.decode_stream(s)
    text = s.result.text.strip()
    print(f"{os.path.basename(p)}: {len(x) / sr:.1f} s audio, {time.time() - t0:.2f} s -> {text!r}")
    ok += bool(text)
if wavs and not ok:
    print("::error::the model produced no text for its own sample recordings"); sys.exit(1)
