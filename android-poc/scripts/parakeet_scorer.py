"""Parakeet (NeMo TDT-CTC 110M) features, greedy text and CTC forced-choice word scores in numpy + onnxruntime.
The same computation as the app (ParakeetScorer.kt); used by the CI check and the real-recordings benchmark."""
import numpy as np, wave

SR = 16000; NFFT = 512; WIN = 400; HOP = 160; NMEL = 80

def hz2mel(f):  # slaney
    f = np.atleast_1d(np.asarray(f, float)); m = f / (200.0 / 3)
    lo = f >= 1000; m[lo] = 15 + np.log(f[lo] / 1000) / (np.log(6.4) / 27)
    return m
def mel2hz(m):
    m = np.atleast_1d(np.asarray(m, float)); f = m * (200.0 / 3)
    lo = m >= 15; f[lo] = 1000 * np.exp((m[lo] - 15) * (np.log(6.4) / 27))
    return f
def melbank():
    fft_f = np.linspace(0, SR / 2, NFFT // 2 + 1)
    pts = mel2hz(np.linspace(hz2mel(0)[0], hz2mel(SR / 2)[0], NMEL + 2))
    fb = np.zeros((NMEL, NFFT // 2 + 1))
    for i in range(NMEL):
        l, c, r = pts[i], pts[i + 1], pts[i + 2]
        fb[i] = np.maximum(0, np.minimum((fft_f - l) / (c - l), (r - fft_f) / (r - c)))
        fb[i] *= 2.0 / (r - l)  # slaney area norm
    return fb
FB = melbank()
HANN = 0.5 - 0.5 * np.cos(2 * np.pi * np.arange(WIN) / WIN)  # periodic hann (torch.hann_window)

def features(x):
    x = np.asarray(x, np.float64)
    x = np.concatenate([x[:1], x[1:] - 0.97 * x[:-1]])          # pre-emphasis
    pad = NFFT // 2
    xp = np.pad(x, (pad, pad), mode='constant')                  # center=True, zero pad (NeMo pad_mode constant)
    n = 1 + (len(xp) - NFFT) // HOP
    win = np.zeros(NFFT); off = (NFFT - WIN) // 2; win[off:off + WIN] = HANN
    frames = np.stack([xp[i * HOP:i * HOP + NFFT] * win for i in range(n)])
    pw = np.abs(np.fft.rfft(frames, NFFT)) ** 2
    mel = np.log(pw @ FB.T + 2 ** -24)                            # [T, 80]
    valid = len(x) // HOP + 1
    mel = mel[:valid]
    mu = mel.mean(0); sd = mel.std(0, ddof=1) + 1e-5
    return ((mel - mu) / sd).T.astype(np.float32)                  # [80, T]

def read_wav(p):
    with wave.open(p) as w:
        sr = w.getframerate(); x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768
    if sr != SR: x = np.interp(np.linspace(0, len(x) - 1, int(len(x) * SR / sr)), np.arange(len(x)), x).astype(np.float32)
    return x

class Parakeet:
    def __init__(self, d):
        import onnxruntime as ort
        o = ort.SessionOptions(); o.intra_op_num_threads = 2
        self.s = ort.InferenceSession(f"{d}/model.int8.onnx", o, providers=['CPUExecutionProvider'])
        self.tok = [l.rsplit(' ', 1)[0] for l in open(f"{d}/tokens.txt", encoding='utf-8').read().splitlines()]
        self.blank = len(self.tok) - 1
        self.id = {t: i for i, t in enumerate(self.tok)}
    def logprobs(self, x):
        f = features(x)[None]
        return self.s.run(None, {'audio_signal': f, 'length': np.array([f.shape[2]], np.int64)})[0][0]  # [T', 1025]
    def greedy(self, lp):
        ids = lp.argmax(1); out = []; prev = -1
        for i in ids:
            if i != prev and i != self.blank: out.append(self.tok[i])
            prev = i
        return ''.join(out).replace('▁', ' ').strip()

# ------------------------------------------------------------------ CTC forced choice
def ctc_logp(lp, y, blank):
    """log P(y | audio) under CTC (sum over all alignments)."""
    T = lp.shape[0]; ext = [blank]
    for t in y: ext += [t, blank]
    S = len(ext)
    if T * 1 < len(y): return -1e9
    a = np.full(S, -np.inf); a[0] = lp[0, blank]
    if S > 1: a[1] = lp[0, ext[1]]
    for t in range(1, T):
        n = np.full(S, -np.inf)
        for s in range(S):
            v = a[s]
            if s >= 1: v = np.logaddexp(v, a[s - 1])
            if s >= 2 and ext[s] != blank and ext[s] != ext[s - 2]: v = np.logaddexp(v, a[s - 2])
            n[s] = v + lp[t, ext[s]]
        a = n
    return np.logaddexp(a[S - 1], a[S - 2]) if S > 1 else a[0]

def segmentations(word, vocab, limit=6):
    """Ways to write '▁'+word with vocabulary pieces (fewest pieces first)."""
    s = '▁' + word; out = []
    def go(i, acc):
        if len(out) > 200: return
        if i == len(s): out.append(acc); return
        for j in range(len(s), i, -1):
            p = s[i:j]
            if p in vocab and len(acc) < 6: go(j, acc + [vocab[p]])
    go(0, [])
    out.sort(key=len)
    return out[:limit]

PUNCT = ['', '.', '?', '!', ',']
def word_score(m, lp, word):
    seqs = []
    for w in {word, word.capitalize()}:
        for seg in segmentations(w, m.id):
            for p in PUNCT:
                seqs.append(seg + ([m.id[p]] if p and p in m.id else []))
    if not seqs: return None
    return float(np.logaddexp.reduce([ctc_logp(lp, y, m.blank) for y in seqs]))

def choice(m, lp, words):
    sc = [word_score(m, lp, w) for w in words]
    v = np.array([s if s is not None else -np.inf for s in sc])
    p = np.exp(v - v.max()); p /= p.sum()
    return dict(zip(words, np.round(p, 3).tolist())), dict(zip(words, sc))
