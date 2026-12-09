"""Tests bench_recordings.py on a synthetic export in the app's format (no audio model needed).

  python3 test_bench_recordings.py [--node node]
The judgement lines are made by the app's own JS (speechCheck.js judgementRecord), the manifest in the same format as
RecordingStore.kt (checked by RecordingStoreTest). Pipeline check only: says nothing about recognition accuracy.
"""
import io, json, os, subprocess, sys, tempfile, wave, zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bench_recordings as B

NODE = sys.argv[sys.argv.index('--node') + 1] if '--node' in sys.argv else 'node'
JS = os.path.join(HERE, '..', '..', 'src', 'lib', 'speechCheck.js')


def judgements(specs):
    code = """
const fs = await import('node:fs');
const { CHECK_ITEMS, attemptLabel, judgementRecord } = await import(%s);
const specs = JSON.parse(fs.readFileSync(0, 'utf8'));
console.log(JSON.stringify(specs.map((s) => {
  const it = CHECK_ITEMS.find((x) => x.target === s.target && x.say === s.say);
  const label = attemptLabel(it, { runId: s.run, attemptId: s.att, take: s.take || 'first', condition: s.cond || 'phone' });
  return { label, judgement: judgementRecord(it, label, { alts: s.alts, ac: s.ac, recId: s.id, engineMode: 'ort' }, { engine: 'sada', sessionId: 1 }) };
})));
""" % json.dumps('file://' + os.path.abspath(JS))
    p = subprocess.run([NODE, '--input-type=module', '-e', code], input=json.dumps(specs), capture_output=True, text=True)
    assert p.returncode == 0, p.stderr
    return json.loads(p.stdout)


def wav_bytes(n=1600):
    b = io.BytesIO()
    with wave.open(b, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000); w.writeframes(b'\0\0' * n)
    return b.getvalue()


def capture(rid, label, snr=18):
    return dict(type='capture', schema=1, recId=rid, sid=1, sampleRate=16000, samples=1600, durationMs=100, mic='phone', snrDb=snr, peak=0.3, label=label)


def analysis(text):
    return dict(type='analysis', sid=1, kind='live', outcome='result', transcript=text, rawScores=[], scoreKind='relative-raw')


def build(path, recs, legacy=()):
    entries = []
    with zipfile.ZipFile(path, 'w') as z:
        for rid, lines in recs:
            z.writestr(f'recordings/{rid}.wav', wav_bytes())
            z.writestr(f'recordings/{rid}.jsonl', ''.join(json.dumps(l) + '\n' for l in lines))
            entries.append(dict(recId=rid, wav=f'recordings/{rid}.wav', metadata=f'recordings/{rid}.jsonl', metadataLines=len(lines), status='present'))
        for rid in legacy:
            z.writestr(f'recordings/{rid}.wav', wav_bytes())
            entries.append(dict(recId=rid, wav=f'recordings/{rid}.wav', metadata=None, metadataLines=0, status='missing'))
        z.writestr('manifest.json', json.dumps(dict(schema=1, sampleRate=16000, recordings=entries)))
        z.writestr('results.json', json.dumps(dict(runs=[dict(rows=[dict(attempts=[dict(engine='android', take='second', recId=None)])])])))


def run():
    specs = [
        dict(id='r1', run='runA', att='runA-a1', target='three', say='three', alts=['three'], ac=[{'w': 'three', 'p': 0.995}, {'w': 'tree', 'p': 0.005}]),
        dict(id='r2', run='runA', att='runA-a2', target='three', say='tree', alts=['Three.'], ac=[{'w': 'three', 'p': 0.26}, {'w': 'tree', 'p': 0.74}]),
        dict(id='r3', run='runA', att='runA-a3', target='pack', say='back', alts=['back'], ac=[{'w': 'pack', 'p': 0.01}, {'w': 'back', 'p': 0.99}]),
        dict(id='r4', run='runA', att='runA-a4', target='pack', say='pack', alts=['back'], ac=[{'w': 'pack', 'p': 0.005}, {'w': 'back', 'p': 0.995}]),
        dict(id='r5', run='runB', att='runB-a1', target='three', say='tree', alts=['Three.'], ac=[{'w': 'three', 'p': 0.95}, {'w': 'tree', 'p': 0.05}], cond='earbuds'),
        dict(id='r6', run='runB', att='runB-a2', target='egg', say='egg', alts=[], take='retry'),
        dict(id='r7', run='runB', att='runB-a3', target='van', say='van', alts=['van'], ac=[{'w': 'van', 'p': 0.6}, {'w': 'fan', 'p': 0.4}]),
        dict(id='r8', run='runB', att='runB-a4', target='pin', say='pin', alts=['pin']),
        dict(id='r9', run='runB', att='runB-a5', target='pin', say='bin', alts=['bin']),
    ]
    made = judgements(specs)
    recs = []
    for s, m in zip(specs, made):
        lines = [capture(s['id'], m['label']), analysis((s['alts'] or [''])[0]), dict(m['judgement'], type='judgement', recId=s['id'])]
        if s['id'] == 'r8':
            lines = lines[:2]                                    # cancelled: no judgement
        if s['id'] == 'r9':
            lines[2] = dict(lines[2], attemptId='runB-a4')       # a judgement of another attempt
        recs.append((s['id'], lines))
    att = {s['id']: s['att'] for s in specs}
    truth = lambda rid, status, said=None, **k: dict(dict(type='truth', kind='ground-truth', source='user', status=status, said=said,
                                                         attemptId=att[rid], recId=rid), **k)
    answers = {
        'r1': [truth('r1', 'as-asked', 'three')],
        'r2': [truth('r2', 'other', 'tree')],
        'r5': [truth('r5', 'other', 'tree')],                              # the false Perfect
        'r7': [truth('r7', 'as-asked', 'van'), truth('r7', 'other', 'vain')],  # corrected later: the latest counts
        'r3': [truth('r3', 'unknown')],
        'r4': [truth('r4', 'other', 'back', attemptId='runX-a9')],         # names another attempt: ignored
    }
    recs = [(rid, lines + answers.get(rid, [])) for rid, lines in recs]
    recs.append(('r10', [capture('r10', None), analysis('go')]))  # not labelled
    d = tempfile.mkdtemp()
    path = os.path.join(d, 'export.zip')
    build(path, recs, legacy=['r0'])
    old = os.path.join(d, 'old.zip')
    with zipfile.ZipFile(old, 'w') as z:
        z.writestr('results.json', '{}'); z.writestr('recordings/r99.wav', wav_bytes())

    tf = os.path.join(d, 'truth.json')
    with open(tf, 'w') as f:
        json.dump({'r1': {'status': 'other', 'said': 'free'}, 'r6': {'status': 'other', 'said': 'egg'}, 'r9': {'status': 'as-asked', 'said': 'pin'}}, f)
    res = B.main([path, old, '--json', os.path.join(d, 'out.json'), '--min-eval', '2', '--truth', tf])
    st = {rid: r['status'] for rid, r in res['recs'].items()}
    assert st == {'r1': 'complete', 'r2': 'complete', 'r3': 'complete', 'r4': 'complete', 'r5': 'complete', 'r6': 'complete', 'r7': 'complete',
                  'r8': 'incomplete', 'r9': 'ambiguous', 'r10': 'incomplete', 'r0': 'missing', 'r99': 'missing'}, st
    dev = {c['recId']: c for c in res['device']}
    assert set(dev) == {'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7'}
    # the regression: tree written as Three. with the sounds saying tree is NOT accepted
    assert dev['r2']['role'] == 'rival' and dev['r2']['outcome'] == 'unclear' and dev['r2']['reason'] == 'text-audio-disagree', dev['r2']
    # when the audio leans to the wrong transcript (19x, below the 100x Perfect margin) it is still accepted, as Close
    # since 9 Dec 2026 (no longer Perfect), and the benchmark shows it
    assert dev['r5']['outcome'] == 'accepted-close', dev['r5']
    assert dev['r1']['outcome'] == 'perfect' and dev['r3']['outcome'] == 'caught' and dev['r4']['outcome'] == 'wrong'
    assert dev['r6']['outcome'] == 'no-decision' and dev['r6']['take'] == 'retry'
    assert dev['r7']['cat'] == 'vf'
    # splits: a run never straddles the two sets
    for run in ('runA', 'runB'):
        assert len({c['split'] for c in res['device'] if c['recId'] in [s['id'] for s in specs if s['run'] == run]}) == 1
    assert B.split_of({'facts': {'label': {'runId': 'runA'}}}, 'run') == B.split_of({'facts': {'label': {'runId': 'runA'}}}, 'run')
    # ground truth: two stages, latest answer wins, "not sure" and unanswered are never scored
    gt = {x['recId']: x for x in res['truth']}
    assert set(gt) == {'r1', 'r2', 'r5', 'r7', 'r6'}, sorted(gt)
    assert gt['r1']['recognition'] == 'exact' and gt['r1']['judgement'] == 'appropriate' and gt['r1']['origin'] == 'app'  # app answer beats the file
    assert gt['r2']['recognition'] == 'different' and gt['r2']['judgement'] == 'not-judged'
    assert gt['r5']['said'] == 'tree' and gt['r5']['verdict'] == 'close' and gt['r5']['judgement'] == 'inappropriate'
    assert gt['r7']['said'] == 'vain' and gt['r7']['recognition'] == 'different' and gt['r7']['judgement'] == 'inappropriate'
    assert gt['r6']['origin'] == 'truth-file' and gt['r6']['recognition'] == 'no-transcript' and gt['r6']['judgement'] == 'no-decision'
    assert 'r3' not in gt and 'r4' not in gt
    # the requested word is never used as ground truth: without answers there is nothing to score
    assert B.main([path, '--min-eval', '2'])['truth'] != [] and all(x['origin'] == 'app' for x in B.main([path, '--min-eval', '2'])['truth'])
    # the same recording in two exports with the same metadata is counted once
    res2 = B.main([path, path, '--min-eval', '2'])
    assert len(res2['device']) == 7
    print('\nbench_recordings: all checks passed')


if __name__ == '__main__':
    run()
