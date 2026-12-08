"""Real-speech benchmark for Speech check exports (Downloads/Sada/Sada-speech-check-*.zip from the phone).

  python3 bench_recordings.py EXPORT.zip [MORE.zip ...] [--split-by run|attempt] [--min-eval 20]
                              [--json OUT.json] [--model MODEL_DIR] [--node node]

1. Checks every WAV against its own metadata (recordings/<recId>.jsonl, written on the phone WITH the audio):
     complete    label (what the learner was asked to say), engine analysis and the page's live judgement, all agreeing
     incomplete  something is missing (e.g. the attempt was cancelled, or the app closed before the judgement)
     ambiguous   the metadata contradicts itself (ids that don't match, two labels, role that doesn't fit the words)
     missing     no metadata at all (recordings from before the labelled format, or an old-format export)
   Only complete recordings are counted. Nothing is guessed: a WAV is never matched to an attempt by order or time.
2. Reports the verdicts the phone gave (device verdicts):
     target said   -> right (Perfect / Close), Wrong (a learner punished for saying it right), not sure, no decision
     rival said    -> caught (Wrong), accepted as Perfect, accepted as Close, not sure, no decision
     other word    -> the same columns as rival
   overall, by contrast (p/b, v/f, th, ...), by word and by recording condition (chosen mic, mic route, SNR band).
3. Keeps a development set and an evaluation set apart, by a stable hash of the run id (default) or attempt id, so the
   same recording always lands in the same set as more data arrives. Any future tuning of the judge's cut-offs must use
   the development set only; the evaluation set is for measuring. The production cut-offs in pronounce.js were chosen on
   synthetic speech only, so no recording in these exports has been used for tuning so far.
4. --model MODEL_DIR (optional; needs numpy + onnxruntime and Node.js): re-runs this checkout's engine and judge on the
   complete recordings, reported in the same tables next to the device verdicts.

The audio scores in the metadata (rawScores) are raw relative model scores normalised within the candidate group; they
are not calibrated probabilities. This script reports decisions, not scores, and never treats a score as a probability.
"""
import argparse, hashlib, io, json, os, subprocess, sys, wave, zipfile
from collections import OrderedDict, defaultdict

ROLES_NON_TARGET = ('rival', 'other')
TARGET_COLS = ('right', 'perfect', 'close', 'wrong', 'unclear', 'no-decision')
OTHER_COLS = ('caught', 'accepted-perfect', 'accepted-close', 'unclear', 'no-decision')


# ----------------------------------------------------------------------------------------------- reading an export

def read_lines(text):
    out, bad = [], 0
    for ln in text.splitlines():
        if not ln.strip():
            continue
        try:
            o = json.loads(ln)
            out.append(o if isinstance(o, dict) else None)
            if not isinstance(o, dict):
                bad += 1
        except ValueError:
            bad += 1
    return [o for o in out if o is not None], bad


def role_of(label):
    t, s, r = label.get('target'), label.get('say'), label.get('rival')
    if s is None or t is None:
        return None
    return 'target' if s == t else 'rival' if r and s == r else 'other'


def check_record(rec_id, lines, bad_lines):
    """-> (status, problems, facts). facts: label, capture, analyses, live, rechecks, replays."""
    problems = []
    caps = [o for o in lines if o.get('type') == 'capture']
    analyses = [o for o in lines if o.get('type') == 'analysis']
    judg = [o for o in lines if o.get('type') == 'judgement']
    if bad_lines:
        problems.append(('ambiguous', f'{bad_lines} unreadable metadata line(s)'))
    if len(caps) > 1:
        problems.append(('ambiguous', f'{len(caps)} capture lines'))
    cap = caps[0] if caps else None
    label = (cap or {}).get('label') if cap else None
    if cap is None:
        problems.append(('incomplete', 'no capture line'))
    else:
        if cap.get('recId') not in (None, rec_id):
            problems.append(('ambiguous', f"capture line names recording {cap.get('recId')}"))
        if not isinstance(label, dict):
            problems.append(('incomplete', 'no label (attempt not labelled when recorded)'))
            label = None
    if label is not None:
        for k in ('attemptId', 'runId', 'target', 'say', 'role', 'take'):
            if label.get(k) in (None, ''):
                problems.append(('incomplete', f'label has no {k}'))
        r = role_of(label)
        if label.get('role') and r and label['role'] != r:
            problems.append(('ambiguous', f"label role {label['role']} but say/target/rival give {r}"))
    for j in judg:
        if j.get('recId') not in (None, rec_id):
            problems.append(('ambiguous', f"judgement names recording {j.get('recId')}"))
        if label is not None and j.get('attemptId') != label.get('attemptId'):
            problems.append(('ambiguous', f"judgement for attempt {j.get('attemptId')} on recording labelled {label.get('attemptId')}"))
        if label is not None and (j.get('target'), j.get('say')) != (label.get('target'), label.get('say')):
            problems.append(('ambiguous', 'judgement and label disagree on target/say'))
    live = [j for j in judg if j.get('engine') == 'sada' and j.get('kind', 'live') == 'live']
    if not analyses:
        problems.append(('incomplete', 'no engine analysis'))
    if not live:
        problems.append(('incomplete', 'no live judgement (attempt cancelled, or app closed before it was judged)'))
    elif len(live) > 1:
        problems.append(('ambiguous', f'{len(live)} live judgements'))
    status = 'complete'
    if any(p[0] == 'incomplete' for p in problems):
        status = 'incomplete'
    if any(p[0] == 'ambiguous' for p in problems):
        status = 'ambiguous'
    facts = dict(label=label, capture=cap, analyses=analyses, live=live[0] if len(live) == 1 else None,
                 rechecks=[j for j in judg if j.get('engine') == 'sada' and j.get('kind') == 'recheck'],
                 replays=[j for j in judg if j.get('engine') == 'phone-replay'])
    return status, [p[1] for p in problems], facts


def load_exports(paths):
    recs = OrderedDict()   # recId -> record
    notes, no_audio = [], []
    for path in paths:
        z = zipfile.ZipFile(path)
        names = set(z.namelist())
        wavs = sorted(n for n in names if n.startswith('recordings/') and n.endswith('.wav'))
        if 'manifest.json' not in names:
            notes.append(f'{os.path.basename(path)}: old export format (no manifest): {len(wavs)} WAV(s) have no metadata')
            for w in wavs:
                rid = os.path.basename(w)[:-4]
                recs.setdefault(rid, dict(recId=rid, export=path, wav=w, status='missing',
                                          problems=['old export format: no metadata'], facts={}, zip=z))
            continue
        man = json.loads(z.read('manifest.json'))
        listed = set()
        for m in man.get('recordings', []):
            rid, wav, meta = m.get('recId'), m.get('wav'), m.get('metadata')
            listed.add(wav)
            if wav not in names:
                rec = dict(recId=rid, export=path, wav=wav, status='ambiguous', problems=['manifest lists a WAV that is not in the zip'], facts={})
            elif not meta or meta not in names:
                rec = dict(recId=rid, export=path, wav=wav, status='missing',
                           problems=['no metadata (recorded before the labelled format, or metadata not written)'], facts={})
            elif os.path.basename(meta)[:-6] != rid or os.path.basename(wav)[:-4] != rid:
                rec = dict(recId=rid, export=path, wav=wav, status='ambiguous', problems=['file names do not match the recording id'], facts={})
            else:
                lines, bad = read_lines(z.read(meta).decode('utf-8', 'replace'))
                st, probs, facts = check_record(rid, lines, bad)
                rec = dict(recId=rid, export=path, wav=wav, status=st, problems=probs, facts=facts)
            rec['zip'] = z
            if rid in recs:   # the same recording in two exports
                old = recs[rid]
                same = json.dumps(old['facts'].get('label'), sort_keys=True) == json.dumps(rec['facts'].get('label'), sort_keys=True)
                if same and old['status'] == rec['status']:
                    # keep the later export (it may carry more judgements, e.g. rechecks)
                    recs[rid] = rec
                    continue
                rec = dict(rec, status='ambiguous', problems=rec['problems'] + ['appears in two exports with different metadata'])
            recs[rid] = rec
        for w in wavs:
            if w not in listed:
                rid = os.path.basename(w)[:-4]
                recs.setdefault(rid, dict(recId=rid, export=path, wav=w, status='missing', problems=['WAV not listed in the manifest'], facts={}, zip=z))
        if 'results.json' in names:
            try:
                res = json.loads(z.read('results.json'))
            except ValueError:
                res = {}
            for run in res.get('runs', []) or []:
                for row in run.get('rows', []) or []:
                    for a in row.get('attempts', []) or []:
                        if not a.get('recId'):
                            no_audio.append(a)
    return recs, notes, no_audio


# ---------------------------------------------------------------------------------------------------- the report

def split_of(rec, by):
    lab = rec['facts'].get('label') or {}
    key = lab.get('runId') if by == 'run' else lab.get('attemptId')
    h = int(hashlib.sha256(str(key).encode()).hexdigest()[:8], 16)
    return 'eval' if h % 2 else 'dev'


def outcome(role, verdict):
    if verdict is None:
        return 'no-decision'
    if role == 'target':
        return {'perfect': 'perfect', 'close': 'close', 'wrong': 'wrong'}.get(verdict, 'unclear')
    return {'wrong': 'caught', 'perfect': 'accepted-perfect', 'close': 'accepted-close'}.get(verdict, 'unclear')


def snr_band(cap):
    v = (cap or {}).get('snrDb')
    if not isinstance(v, (int, float)):
        return 'snr unknown'
    return 'snr <10 dB' if v < 10 else 'snr 10-20 dB' if v < 20 else 'snr >=20 dB'


def tally(cases):
    """cases: [(role, outcome)] -> {'target': Counter, 'nontarget': {role: Counter}}"""
    t = defaultdict(int)
    nt = defaultdict(lambda: defaultdict(int))
    for role, oc in cases:
        if role == 'target':
            t['n'] += 1; t[oc] += 1
            if oc in ('perfect', 'close'):
                t['right'] += 1
        else:
            nt[role]['n'] += 1; nt[role][oc] += 1
    return t, nt


def fmt_counts(c, cols):
    n = c.get('n', 0)
    if not n:
        return 'n=0'
    return f'n={n:<3} ' + '  '.join(f"{k} {c.get(k, 0)} ({100 * c.get(k, 0) / n:.0f}%)" for k in cols)


def report(title, cases, out):
    t, nt = tally([(c['role'], c['outcome']) for c in cases])
    out.append(f'  {title}')
    out.append(f'    target said : {fmt_counts(t, TARGET_COLS)}')
    for role in ROLES_NON_TARGET:
        if nt[role].get('n'):
            out.append(f'    {role + " said":12}: {fmt_counts(nt[role], OTHER_COLS)}')


def grouped(cases, keyf, title, out):
    groups = OrderedDict()
    for c in sorted(cases, key=lambda c: str(keyf(c))):
        groups.setdefault(keyf(c), []).append(c)
    out.append(f'  -- {title}')
    for k, cs in groups.items():
        report(str(k), cs, out)


def section(name, cases, out, min_eval=None):
    out.append('')
    out.append(f'== {name}: {len(cases)} recordings')
    if min_eval is not None and len(cases) < min_eval:
        out.append(f'   (fewer than {min_eval} recordings: too few for a reliable estimate; the numbers are shown but should not be relied on)')
    if not cases:
        return
    report('all', cases, out)
    grouped(cases, lambda c: c['cat'], 'by contrast', out)
    grouped(cases, lambda c: f"{c['target']} (said {c['say']})", 'by word', out)
    grouped(cases, lambda c: f"chosen: {c['condition']} / mic route: {c['mic']}", 'by condition', out)
    grouped(cases, lambda c: c['snr'], 'by signal-to-noise', out)


def cases_from(recs, verdict_of):
    out = []
    for r in recs:
        lab, cap = r['facts']['label'], r['facts']['capture']
        v = verdict_of(r)
        out.append(dict(recId=r['recId'], role=lab['role'], outcome=outcome(lab['role'], v), verdict=v, target=lab['target'], say=lab['say'],
                        cat=lab.get('cat') or 'unknown', condition=lab.get('condition') or 'unknown', mic=(cap or {}).get('mic') or 'unknown',
                        snr=snr_band(cap), split=r['split'], take=lab.get('take'), reason=(r['facts']['live'] or {}).get('reason')))
    return out


def rejudge(recs, model_dir, node):
    """Re-runs this checkout's engine (Parakeet via onnxruntime) and judge on the recordings -> {recId: verdict}."""
    import numpy as np
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from parakeet_scorer import Parakeet, choice
    m = Parakeet(model_dir)
    items = []
    for r in recs:
        lab = r['facts']['label']
        with wave.open(io.BytesIO(r['zip'].read(r['wav']))) as w:
            x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768
        lp = m.logprobs(np.concatenate([np.zeros(1600, np.float32), x, np.zeros(3200, np.float32)]))
        text = m.greedy(lp)
        live = r['facts']['live'] or {}
        group = [a['w'] for a in live.get('rawScores') or []] or [lab['target']] + ([lab['rival']] if lab.get('rival') else [])
        group = list(dict.fromkeys(g.lower() for g in group))
        hw = ''.join(c for c in text.lower() if c.isalpha() or c == ' ').split()
        if len(hw) == 1 and hw[0] not in group:
            group.append(hw[0])
        post = choice(m, lp, group)[0] if len(group) >= 2 else {}
        items.append(dict(recId=r['recId'], n=lab.get('item'), target=lab['target'], say=lab['say'], rival=lab.get('rival'), mode=lab.get('mode'),
                          cat=lab.get('cat'), alts=[text] if text else [], ac=[{'w': w, 'p': p} for w, p in post.items()]))
    js = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'src', 'lib', 'speechCheck.js')
    code = """
const fs = await import('node:fs');
const { judgeAttempt } = await import(%s);
const items = JSON.parse(fs.readFileSync(0, 'utf8'));
console.log(JSON.stringify(Object.fromEntries(items.map((c) => [c.recId, c.alts.length ? judgeAttempt(c, c).now : null]))));
""" % json.dumps('file://' + os.path.abspath(js))
    p = subprocess.run([node, '--input-type=module', '-e', code], input=json.dumps(items), capture_output=True, text=True)
    if p.returncode:
        raise SystemExit(p.stderr)
    return json.loads(p.stdout)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('exports', nargs='+')
    ap.add_argument('--split-by', choices=('run', 'attempt'), default='run')
    ap.add_argument('--min-eval', type=int, default=20)
    ap.add_argument('--json')
    ap.add_argument('--model')
    ap.add_argument('--node', default='node')
    a = ap.parse_args(argv)

    recs, notes, no_audio = load_exports(a.exports)
    out = ['Sada speech check benchmark (device verdicts; raw audio scores are not calibrated probabilities)']
    out += [f'note: {n}' for n in notes]
    by_status = defaultdict(list)
    for r in recs.values():
        by_status[r['status']].append(r)
    out.append(f"recordings: {len(recs)}  complete {len(by_status['complete'])}  incomplete {len(by_status['incomplete'])}  "
               f"ambiguous {len(by_status['ambiguous'])}  missing {len(by_status['missing'])}")
    for st in ('ambiguous', 'incomplete', 'missing'):
        for r in by_status[st]:
            out.append(f"  {st:10} {r['recId']:16} {'; '.join(r['problems'])}")
    if no_audio:
        kinds = defaultdict(int)
        no_audio = list({x.get('attemptId') or id(x): x for x in no_audio}.values())
        for x in no_audio:
            kinds[f"{x.get('engine')}/{x.get('take')}"] += 1
        out.append('attempts without audio (not benchmarked here): ' + ', '.join(f'{k} {v}' for k, v in sorted(kinds.items())))

    complete = by_status['complete']
    for r in complete:
        r['split'] = split_of(r, a.split_by)
    out.append(f"split by {a.split_by}: development {sum(r['split'] == 'dev' for r in complete)}, evaluation {sum(r['split'] == 'eval' for r in complete)}"
               " (stable hash; tune only on development)")
    if complete and not all(any(r['split'] == s for r in complete) for s in ('dev', 'eval')):
        out.append(f"  one set is empty: with few {a.split_by}s the hash can put them all on one side; "
                   + ("record more runs, or use --split-by attempt" if a.split_by == 'run' else "record more attempts"))

    device = cases_from(complete, lambda r: r['facts']['live'].get('verdict'))
    section('EVALUATION set, device verdicts', [c for c in device if c['split'] == 'eval'], out, a.min_eval)
    section('DEVELOPMENT set, device verdicts', [c for c in device if c['split'] == 'dev'], out)
    rej = None
    if a.model:
        rej = rejudge(complete, a.model, a.node)
        again = cases_from(complete, lambda r: rej.get(r['recId']))
        section('EVALUATION set, re-judged with this checkout', [c for c in again if c['split'] == 'eval'], out, a.min_eval)
        section('DEVELOPMENT set, re-judged with this checkout', [c for c in again if c['split'] == 'dev'], out)
    print('\n'.join(out))
    if a.json:
        with open(a.json, 'w') as f:
            json.dump(dict(recordings=[dict(recId=r['recId'], export=os.path.basename(r['export']), wav=r['wav'], status=r['status'],
                                            problems=r['problems'], split=r.get('split')) for r in recs.values()],
                           device=device, rejudged=rej, splitBy=a.split_by), f, indent=1)
    return dict(recs=recs, device=device)


if __name__ == '__main__':
    main()
