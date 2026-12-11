"""Real-weight split/export parity, including spatial shapes unlike the trace."""
import sys
from pathlib import Path
import numpy as np
import torch
import onnxruntime as ort
sys.path.insert(0,str(Path('.tools/video-depth-anything').resolve()))
from video_depth_anything.video_depth import VideoDepthAnything
m=VideoDepthAnything(encoder='vits',features=64,out_channels=[48,96,192,384]).eval()
m.load_state_dict(torch.load('.tools/video-depth-models/video_depth_anything_vits.pth',weights_only=True,map_location='cpu'))
torch.set_num_threads(4)
options=ort.SessionOptions();options.intra_op_num_threads=4
sessions={n:ort.InferenceSession('.tools/video-depth-browser/'+n+'.onnx',sess_options=options,providers=['CPUExecutionProvider']) for n in ['encoder','temporal','decoder']}
with torch.inference_mode():
 for ph,pw in [(4,6),(6,4),(5,5)]:
  torch.manual_seed(42)
  image=torch.randn(1,3,ph*14,pw*14)
  pos=m.pretrained.interpolate_pos_encoding(torch.empty(1,ph*pw+1,384),ph*14,pw*14)
  f=sessions['encoder'].run(None,{'image':image.numpy(),'position':pos.numpy()})
  gold=m.pretrained.get_intermediate_layers(image,[2,5,8,11],reshape=True)
  for x,y in zip(f,gold):np.testing.assert_allclose(x,y.numpy(),rtol=1e-4,atol=1e-4)
  features=[torch.randn(32,384,ph,pw) for _ in range(4)]
  temporal=sessions['temporal'].run(None,{f'f{i+1}':features[i].numpy() for i in [1,2,3]})[0]
  # The original head still receives 32 frames; compare all decoder microbatches.
  expected=m.head([(x.flatten(2).transpose(1,2),None) for x in features],ph,pw,32)[0].relu().numpy()
  actual=np.concatenate([sessions['decoder'].run(None,{'f1':features[0][i:i+1].numpy(),'f2':features[1][i:i+1].numpy(),'path3':temporal[i:i+1]})[0] for i in range(32)])
  np.testing.assert_allclose(actual,expected,rtol=1e-4,atol=1e-4)
  print('PASS real weights shape',ph,pw,'max depth error',float(abs(actual-expected).max()),flush=True)
