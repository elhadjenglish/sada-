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

MAX_PIECES = 12

def segmentations(word, vocab, limit=6):
    """Ways to write '▁'+word with vocabulary pieces (fewest pieces first). A phrase's spaces are word starts ('▁')."""
    s = '▁' + word.replace(' ', '▁'); out = []
    def go(i, acc):
        if len(out) > 200: return
        if i == len(s): out.append(acc); return
        for j in range(len(s), i, -1):
            p = s[i:j]
            if p in vocab and len(acc) < MAX_PIECES: go(j, acc + [vocab[p]])
    go(0, [])
    out.sort(key=len)
    return out[:limit]

PUNCT = ['', '.', '?', '!', ',']
def word_score_shortest(m, lp, word):
    """The 9 Dec 2026 score: only the 6 shortest spellings (kept to compare; see text_score)."""
    seqs = []
    for w in {word, word.capitalize()}:
        for seg in segmentations(w, m.id):
            for p in PUNCT:
                seqs.append(seg + ([m.id[p]] if p and p in m.id else []))
    if not seqs: return None
    return float(np.logaddexp.reduce([ctc_logp(lp, y, m.blank) for y in seqs]))

def word_score(m, lp, word):
    """log P(word or phrase | audio) over every spelling (ParakeetScorer.wordLogProb)."""
    return text_score(m, lp, word)

def choice(m, lp, words):
    sc = [word_score(m, lp, w) for w in words]
    v = np.array([s if s is not None else -np.inf for s in sc])
    p = np.exp(v - v.max()); p /= p.sum()
    return dict(zip(words, np.round(p, 3).tolist())), dict(zip(words, sc))


# ------------------------------------------------------------------ all spellings at once (Sada judge v3)
def piece_edges(text, vocab):
    """Every vocabulary piece that spells part of '▁'+text ('▁' also for each space): [(start, end, id)]."""
    s = '▁' + text.replace(' ', '▁')
    return s, [(i, j, vocab[s[i:j]]) for i in range(len(s)) for j in range(i + 1, min(len(s), i + 24) + 1) if s[i:j] in vocab]

def graph_logp(lp, text, vocab, blank, end_ids=()):
    """log P(text | audio) under CTC, summed over EVERY way to write text with the model's pieces (not only the
    shortest ones), optionally followed by one of end_ids (final punctuation). Exact: a CTC forward pass over the
    graph of pieces instead of over one piece sequence."""
    s, edges = piece_edges(text, vocab)
    L = len(s)
    # extra edges for an optional final punctuation mark: from L to L+1
    edges = edges + [(L, L + 1, e) for e in end_ids]
    ends = {L, L + 1} if end_ids else {L}
    E = len(edges); N = L + 2
    if not any(e[0] == 0 for e in edges): return None
    T = lp.shape[0]
    NEG = -np.inf
    start_at = {}
    for k, (i, j, t) in enumerate(edges): start_at.setdefault(i, []).append(k)
    # states: E token states, then N blank states (one per position)
    a_tok = np.full(E, NEG); a_bl = np.full(N, NEG)
    a_bl[0] = lp[0, blank]
    for k in start_at.get(0, []): a_tok[k] = lp[0, edges[k][2]]
    tok_ids = np.array([e[2] for e in edges]); tok_end = np.array([e[1] for e in edges]); tok_start = np.array([e[0] for e in edges])
    for t in range(1, T):
        n_tok = np.full(E, NEG); n_bl = np.full(N, NEG)
        # into blank at position p: stay in blank p, or leave a token that ends at p
        into_bl = a_bl.copy()
        for k in range(E):
            if a_tok[k] > NEG: into_bl[tok_end[k]] = np.logaddexp(into_bl[tok_end[k]], a_tok[k])
        n_bl = into_bl + lp[t, blank]
        for k in range(E):
            v = a_tok[k]                                   # stay on the same token
            p0 = tok_start[k]
            v = np.logaddexp(v, a_bl[p0])                  # from the blank before it
            for q in range(E):                             # straight from a token that ends where this one starts
                if tok_end[q] == p0 and a_tok[q] > NEG and tok_ids[q] != tok_ids[k]: v = np.logaddexp(v, a_tok[q])
            n_tok[k] = v + lp[t, tok_ids[k]]
        a_tok, a_bl = n_tok, n_bl
    tot = NEG
    for p in ends:
        tot = np.logaddexp(tot, a_bl[p]) if p < N else tot
    for k in range(E):
        if tok_end[k] in ends: tot = np.logaddexp(tot, a_tok[k])
    return float(tot)

PUNCT_END = ['.', '?', '!', ',']
def text_score(m, lp, text):
    """log P(text | audio): every spelling with the model's pieces, as written or capitalised, with or without one
    final punctuation mark. Null if it can't be written."""
    end_ids = tuple(m.id[p] for p in PUNCT_END if p in m.id)
    vals = [graph_logp(lp, w, m.id, m.blank, end_ids) for w in dict.fromkeys([text, text[:1].upper() + text[1:]])]
    vals = [v for v in vals if v is not None]
    return float(np.logaddexp.reduce(vals)) if vals else None
