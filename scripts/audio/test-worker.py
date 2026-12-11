#!/usr/bin/env python3
"""Deterministic orchestration fixture. Does not simulate separation quality."""
import sys, json, time, pathlib, subprocess
a = sys.argv
models = pathlib.Path(a[a.index('--models') + 1])
with (models / 'starts').open('a') as f:
    f.write('start\n')
def separate(source, output):
    out = pathlib.Path(output)
    retry = models / 'retry-once'
    if retry.exists():
        retry.unlink()
        raise RuntimeError('temporary fixture failure')
    time.sleep(0.3)
    with (models / 'calls').open('a') as f:
        f.write('call\n')
    for stem in ('vocals', 'background'):
        subprocess.run(['ffmpeg', '-v', 'error', '-i', source, str(out / (stem + '.wav'))], check=True)
    (out / 'stems.json').write_text(json.dumps({s: str(out / (s + '.wav')) for s in ('vocals', 'background')}))
if '--resident' in a:
    for line in sys.stdin:
        try:
            request = json.loads(line)
            separate(request['input'], request['output'])
            print('POPX_RESULT ' + json.dumps({'ok': True}), flush=True)
        except Exception:
            print('POPX_RESULT ' + json.dumps({'ok': False}), flush=True)
else:
    separate(a[a.index('--input') + 1], a[a.index('--output') + 1])
