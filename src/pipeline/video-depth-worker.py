"""Bounded-memory offline Video Depth Anything inference.

Window/keyframe/alignment algorithm adapted from ByteDance Video Depth Anything
(Apache-2.0), commit 4f5ae23172ba60fd7bc11ef671cca678842c7072.
License: scripts/depth/LICENSE-Video-Depth-Anything.
Changes: spatial microbatching, disk-backed frames/depths, incremental alignment,
CPU-only execution, process lifetime handling and application progress reporting.
Uses the original temporal model, not the experimental streaming estimator.
"""
import argparse
import ctypes
import json
import os
import sys

def report(progress, stage):
    print('POPX_DEPTH ' + json.dumps(dict(progress=progress, stage=stage)), flush=True)

def main():
    p = argparse.ArgumentParser()
    for name in ['repository', 'model', 'frames', 'depths', 'output']:
        p.add_argument('--' + name, required=True)
    for name in ['width', 'height', 'count']:
        p.add_argument('--' + name, required=True, type=int)
    args = p.parse_args()
    parent = os.getppid()
    if sys.platform == 'linux':
        ctypes.CDLL(None).prctl(1, 15)
        if os.getppid() != parent:
            raise RuntimeError('Parent exited')
    sys.path.insert(0, args.repository)
    import cv2
    import numpy as np
    import torch
    import torch.nn.functional as F
    from torchvision.transforms import Compose
    from video_depth_anything.video_depth import VideoDepthAnything, INFER_LEN, OVERLAP, KEYFRAMES, INTERP_LEN
    from video_depth_anything.util.transform import Resize, NormalizeImage, PrepareForNet
    from utils.util import compute_scale_and_shift, get_interpolate_frames
    torch.set_num_threads(int(os.environ.get('OMP_NUM_THREADS', '4')))
    cv2.setNumThreads(1)
    model = VideoDepthAnything(encoder='vits', features=64, out_channels=[48, 96, 192, 384])
    model.load_state_dict(torch.load(args.model, map_location='cpu', weights_only=True), strict=True)
    model.eval()
    # Spatial encoder is frame-independent. Microbatch it without changing the
    # 32-frame temporal head or its attention/keyframe context.
    original = model.pretrained.get_intermediate_layers
    def spatial_microbatch(x, *a, **kw):
        pieces = [original(part, *a, **kw) for part in x.split(1)]
        return tuple(tuple(torch.cat([piece[i][j] for piece in pieces]) for j in range(2))
                     for i in range(len(pieces[0])))
    model.pretrained.get_intermediate_layers = spatial_microbatch
    h, w, count = args.height, args.width, args.count
    frames = np.memmap(args.frames, dtype=np.uint8, mode='r', shape=(count, h, w, 3))
    depths = np.memmap(args.depths, dtype=np.float32, mode='w+', shape=(count + INFER_LEN, h, w))
    input_size = 518
    ratio = max(h, w) / min(h, w)
    if ratio > 1.78:
        input_size = round(int(input_size * 1.777 / ratio) / 14) * 14
    transform = Compose([
        Resize(width=input_size, height=input_size, resize_target=False, keep_aspect_ratio=True,
               ensure_multiple_of=14, resize_method='lower_bound', image_interpolation_method=cv2.INTER_CUBIC),
        NormalizeImage(mean=[.485,.456,.406], std=[.229,.224,.225]), PrepareForNet(),
    ])
    step, align_len = INFER_LEN - OVERLAP, OVERLAP - INTERP_LEN
    pre_input, ref_align, written = None, [], 0
    with torch.inference_mode():
        for start in range(0, count, step):
            cur_input = torch.stack([torch.from_numpy(transform(
                {'image': frames[min(start+i, count-1)].astype(np.float32)/255})['image'])
                for i in range(INFER_LEN)]).unsqueeze(0)
            if pre_input is not None:
                cur_input[:, :OVERLAP] = pre_input[:, KEYFRAMES]
            raw = model(cur_input)
            raw = F.interpolate(raw.flatten(0,1).unsqueeze(1), size=(h,w), mode='bilinear', align_corners=True)
            window = raw[:,0].numpy()
            if not np.isfinite(window).all():
                raise RuntimeError('Non-finite model output')
            if written == 0:
                depths[:INFER_LEN] = window
                written = INFER_LEN
                ref_align = [window[k].copy() for k in KEYFRAMES[:align_len]]
            else:
                scale, shift = compute_scale_and_shift(np.concatenate(window[:align_len]),
                    np.concatenate(ref_align), np.concatenate(np.ones_like(ref_align)==1))
                aligned = np.maximum(window * scale + shift, 0)
                depths[written-INTERP_LEN:written] = get_interpolate_frames(
                    list(depths[written-INTERP_LEN:written]), list(aligned[align_len:OVERLAP]))
                depths[written:written+step] = aligned[OVERLAP:]
                written += step
                ref_align = ref_align[:1] + [aligned[k].copy() for k in KEYFRAMES[1:align_len]]
            pre_input = cur_input
            del raw, window
            depths.flush()
            report(round(10 + 80 * min(start+step, count)/count), '提取深度')
    # A single normalization across the whole video preserves relative depth.
    lo, hi = float('inf'), float('-inf')
    for i in range(count):
        lo, hi = min(lo, float(depths[i].min())), max(hi, float(depths[i].max()))
    if not np.isfinite([lo, hi]).all() or hi <= lo:
        raise RuntimeError('Depth output is empty')
    with open(args.output, 'wb') as out:
        for i in range(count):
            out.write(np.clip((depths[i]-lo)/(hi-lo)*255,0,255).astype(np.uint8).tobytes())
    report(92, '编码深度视频')

if __name__ == '__main__':
    main()
