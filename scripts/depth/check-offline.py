"""Compare disk-backed window stitching with the unmodified upstream algorithm.
Uses a deterministic temporal predictor; this is not model quality evidence.
"""
import importlib.util
import sys
import tempfile
from pathlib import Path
import numpy as np
import torch
sys.path.insert(0, str(Path('.tools/video-depth-anything').resolve()))
import video_depth_anything.video_depth as upstream
torch.set_num_threads(2)
class Predictor:
    metric=False
    def __init__(self, **kw):
        self.pretrained=type('Spatial',(),{'get_intermediate_layers':lambda *a,**kw:()})()
    def load_state_dict(self,*a,**kw):pass
    def eval(self):return self
    def forward(self,x):
        # Include temporal context so incorrect retained keyframes change outputs.
        return torch.relu(x[:,:,0]+x[:,:,1].mean(dim=(1,2,3),keepdim=True)+3)
    __call__=forward
frames=np.random.default_rng(42).integers(0,256,size=(50,14,28,3),dtype=np.uint8)
expected,_=upstream.VideoDepthAnything.infer_video_depth(Predictor(),frames,24,device='cpu',fp32=True)
upstream.VideoDepthAnything=Predictor
torch.load=lambda *a,**kw:{}
root=Path(tempfile.mkdtemp(prefix='popx-depth-parity-'))
frames.tofile(root/'frames.rgb')
sys.argv=['worker','--repository',str(Path('.tools/video-depth-anything').resolve()),'--model','fixture',
    '--frames',str(root/'frames.rgb'),'--depths',str(root/'depths.f32'),'--output',str(root/'gray'),
    '--width','28','--height','14','--count','50']
spec=importlib.util.spec_from_file_location('worker','src/pipeline/video-depth-worker.py')
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);module.main()
actual=np.memmap(root/'depths.f32',mode='r',dtype=np.float32,shape=(82,14,28))[:50]
np.testing.assert_allclose(actual,expected,rtol=1e-5,atol=1e-5)
gray=np.fromfile(root/'gray',dtype=np.uint8).reshape(frames.shape[:3])
gold=np.clip((expected-expected.min())/(expected.max()-expected.min())*255,0,255).astype(np.uint8)
assert np.abs(gray.astype(int)-gold.astype(int)).max() <= 1
print('PASS 50-frame/3-window stitching matches upstream within 1e-5; max absolute error',float(np.abs(actual-expected).max()),'gray error <= 1/255')
