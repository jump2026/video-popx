"""Isolated BS-RoFormer worker. Input/output are local paths supplied by Node."""
import argparse
import json
import logging
import hashlib
import os
import threading
import time
import sys
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument('--input')
parser.add_argument('--output', required=True)
parser.add_argument('--models', required=True)
parser.add_argument('--prepare', action='store_true')
parser.add_argument('--resident', action='store_true')
args = parser.parse_args()
parent = os.getppid()
def watch_parent():
    while True:
        time.sleep(1)
        if os.getppid() != parent:
            os._exit(130)
threading.Thread(target=watch_parent, daemon=True).start()

import torch
torch.set_num_threads(int(os.environ.get('OMP_NUM_THREADS', '4')))
from audio_separator.separator import Separator

model = 'model_bs_roformer_ep_317_sdr_12.9755.ckpt'
separator = Separator(
    log_level=logging.WARNING, model_file_dir=args.models, output_dir=args.output,
    output_format='WAV', normalization_threshold=1.0,
    use_autocast=os.environ.get('AUDIO_SEPARATION_AUTOCAST') == '1',
    mdxc_params={'segment_size': 256, 'override_model_segment_size': True, 'batch_size': 1, 'overlap': 2},
)
if args.prepare:
    separator.download_model_files(model)
    digest = hashlib.file_digest(open(Path(args.models, model), 'rb'), 'sha256').hexdigest()
    if digest != '5b84f37e8d444c8cb30c79d77f613a41c05868ff9c9ac6c7049c00aefae115aa':
        raise RuntimeError('BS-RoFormer checkpoint checksum mismatch')
    Path(args.models, 'ready.json').write_text(json.dumps({'model': model, 'sha256': digest, 'runtime': 'audio-separator-0.30.2'}))
else:
    protocol = sys.stdout
    if args.resident:
        sys.stdout = sys.stderr
    separator.load_model(model_filename=model)

    def separate(source, output):
        separator.output_dir = output
        separator.model_instance.output_dir = output
        separator.separate(source, {'Vocals': 'vocals', 'Instrumental': 'background'})
        paths = {name: str(Path(output, name + '.wav').resolve()) for name in ('vocals', 'background')}
        if not all(Path(path).is_file() for path in paths.values()):
            raise RuntimeError('Model did not return both audio stems')
        Path(output, 'stems.json').write_text(json.dumps(paths))

    if args.resident:
        for line in sys.stdin:
            try:
                request = json.loads(line)
                separate(request['input'], request['output'])
                print('POPX_RESULT ' + json.dumps({'ok': True}), file=protocol, flush=True)
            except Exception:
                logging.exception('Audio separation failed')
                print('POPX_RESULT ' + json.dumps({'ok': False}), file=protocol, flush=True)
    else:
        separate(args.input, args.output)
