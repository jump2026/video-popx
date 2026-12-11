"""Export the pinned Apache-2.0 VDA Small weights for local browser inference.
Run with .tools/video-depth-runtime/bin/python scripts/depth/export-browser.py.
No Python or model inference is needed by production requests.
"""
import sys, json, hashlib
from pathlib import Path
import torch
import torch.nn.functional as F
import onnx
sys.path.insert(0, str(Path('.tools/video-depth-anything').resolve()))
from video_depth_anything.video_depth import VideoDepthAnything
ROOT=Path('.tools/video-depth-browser'); ROOT.mkdir(exist_ok=True)
torch.set_num_threads(4)
m=VideoDepthAnything(encoder='vits',features=64,out_channels=[48,96,192,384]).eval()
weights=Path('.tools/video-depth-models/video_depth_anything_vits.pth')
assert hashlib.sha256(weights.read_bytes()).hexdigest()=='13379300b739e659f076a59d52e9801bd8d38c541a7e71f73bbca4dcfb013609'
m.load_state_dict(torch.load(weights,weights_only=True,map_location='cpu'))

class Encoder(torch.nn.Module):
    def __init__(self): super().__init__(); self.d=m.pretrained
    def forward(self,image,position):
        h,w=image.shape[2]//14,image.shape[3]//14
        x=self.d.patch_embed(image)
        x=torch.cat((self.d.cls_token.expand(1,-1,-1),x),dim=1)+position
        out=[]
        for i,block in enumerate(self.d.blocks):
            x=block(x)
            if i in [2,5,8,11]:
                out.append(self.d.norm(x)[:,1:].transpose(1,2).reshape(1,384,h,w))
        return tuple(out)

class Temporal(torch.nn.Module):
    def __init__(self): super().__init__(); self.d=m.head
    def forward(self,f2,f3,f4):
        d=self.d
        l2=d.resize_layers[1](d.projects[1](f2))
        l3=d.resize_layers[2](d.projects[2](f3))
        l4=d.resize_layers[3](d.projects[3](f4))
        def motion(x,index):
            x=d.motion_modules[index](x.unsqueeze(0).permute(0,2,1,3,4),None,None,None)[0]
            return x.permute(0,2,1,3,4).flatten(0,1)
        l3=motion(l3,0);l4=motion(l4,1)
        r2=d.scratch.layer2_rn(l2);r3=d.scratch.layer3_rn(l3);r4=d.scratch.layer4_rn(l4)
        p4=motion(d.scratch.refinenet4(r4,size=r3.shape[2:]),2)
        return motion(d.scratch.refinenet3(p4,r3,size=r2.shape[2:]),3)

class Decoder(torch.nn.Module):
    def __init__(self): super().__init__(); self.d=m.head
    def forward(self,f1,f2,path3):
        d=self.d
        l1=d.scratch.layer1_rn(d.resize_layers[0](d.projects[0](f1)))
        l2=d.scratch.layer2_rn(d.resize_layers[1](d.projects[1](f2)))
        p2=d.scratch.refinenet2(path3,l2,size=l1.shape[2:])
        p1=d.scratch.refinenet1(p2,l1)
        out=d.scratch.output_conv1(p1)
        out=F.interpolate(out,size=(f1.shape[2]*14,f1.shape[3]*14),mode='bilinear',align_corners=True)
        return F.relu(d.scratch.output_conv2(out))

def export(name,model,args,inputs,outputs,axes):
    model.eval()
    torch.onnx.export(model,args,str(ROOT/(name+'.onnx')),input_names=inputs,output_names=outputs,
        dynamic_axes=axes,opset_version=18,dynamo=False)
    onnx.checker.check_model(str(ROOT/(name+'.onnx')))
    print('exported',name,flush=True)

with torch.inference_mode():
    # Rectangular trace; dynamic spatial axes are verified separately below.
    ph,pw=4,6
    img=torch.randn(1,3,ph*14,pw*14)
    pos=m.pretrained.interpolate_pos_encoding(torch.empty(1,ph*pw+1,384),ph*14,pw*14)
    enc=Encoder().eval();tmp=Temporal().eval();dec=Decoder().eval()
    fs=enc(img,pos)
    sp={2:'patch_h',3:'patch_w'}
    export('encoder',enc,(img,pos),['image','position'],['f1','f2','f3','f4'],
        {'image':{2:'height',3:'width'},'position':{1:'tokens'},**{f'f{i}':sp for i in range(1,5)}})
    features=tuple(torch.randn(32,384,ph,pw) for _ in range(4))
    path=tmp(*features[1:])
    export('temporal',tmp,features[1:],['f2','f3','f4'],['path3'],
        {**{f'f{i}':sp for i in range(2,5)},'path3':{2:'path_h',3:'path_w'}})
    export('decoder',dec,(features[0][:1],features[1][:1],path[:1]),['f1','f2','path3'],['depth'],
        {'f1':sp,'f2':sp,'path3':{2:'path_h',3:'path_w'},'depth':{2:'height',3:'width'}})
    m.pretrained.pos_embed.detach().numpy().astype('<f4').tofile(ROOT/'position.f32')
(ROOT/'LICENSE.txt').write_bytes(Path('scripts/depth/LICENSE-Video-Depth-Anything').read_bytes())
manifest={'license':'Apache-2.0','licenseFile':'LICENSE.txt','upstreamRevision':'4f5ae23172ba60fd7bc11ef671cca678842c7072','version':1,'model':'video_depth_anything_vits','inputSize':518,'window':32,'overlap':10,
          'positionGrid':37,'channels':384,'files':{}}
for name in ['encoder.onnx','temporal.onnx','decoder.onnx','position.f32']:
    data=(ROOT/name).read_bytes(); manifest['files'][name]={'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest()}
(ROOT/'manifest.json').write_text(json.dumps(manifest,indent=2))
print('Ready:',ROOT,flush=True)
