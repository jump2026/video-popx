#!/usr/bin/env python3
"""Deterministic wire fixture; never presented as depth estimation."""
import argparse
import pathlib
import time
p = argparse.ArgumentParser()
for name in ['model', 'output']:
    p.add_argument('--'+name)
for name in ['width','height','count']:
    p.add_argument('--'+name, type=int)
a, _ = p.parse_known_args()
root = pathlib.Path(a.model).parent
with open(root/'calls', 'a') as f:
    f.write('call'+chr(10))
time.sleep(.4)
if (root/'fail').exists():
    raise RuntimeError('fixture failure')
if (root/'wait').exists():
    time.sleep(20)
row = bytes(round(x/(a.width-1)*255) for x in range(a.width))
with open(a.output, 'wb') as f:
    for _ in range(a.height*a.count):
        f.write(row)
print('POPX_DEPTH {"progress":90,"stage":"fixture"}', flush=True)
