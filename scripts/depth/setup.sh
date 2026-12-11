#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
command -v uv >/dev/null
command -v ffmpeg >/dev/null
VDA_REV=4f5ae23172ba60fd7bc11ef671cca678842c7072
VDA_MODEL_REV=256875362cff76724b920335dfb4b29dd611f66e
VDA_SHA=13379300b739e659f076a59d52e9801bd8d38c541a7e71f73bbca4dcfb013609
if [ ! -d .tools/video-depth-anything/.git ]; then
  git clone --filter=blob:none --no-checkout https://github.com/DepthAnything/Video-Depth-Anything.git .tools/video-depth-anything
fi
git -C .tools/video-depth-anything fetch origin "$VDA_REV"
git -C .tools/video-depth-anything checkout --detach "$VDA_REV"
# This is a Node subprocess dependency, not a second deployable Python service.
if [ -f .tools/video-depth-anything/requirements.txt ]; then
  mv .tools/video-depth-anything/requirements.txt .tools/video-depth-anything/runtime-packages.txt
fi
uv venv --python 3.11 --allow-existing .tools/video-depth-runtime
VDA_PY=.tools/video-depth-runtime/bin/python
if [ -x .tools/audio-separator/bin/python ] && .tools/audio-separator/bin/python -c 'import torch,torchvision,numpy,einops,tqdm; assert torch.__version__ == "2.8.0+cpu"' >/dev/null 2>&1; then
  # Reuse the read-only CPU runtime already installed for audio; do not mutate it.
  "$VDA_PY" -c 'from pathlib import Path; import sysconfig; (Path(sysconfig.get_paths()["purelib"])/"audio-runtime.pth").write_text(str(Path(".tools/audio-separator/lib/python3.11/site-packages").resolve())+chr(10))'
else
  uv pip install --python "$VDA_PY" --index-url https://download.pytorch.org/whl/cpu torch==2.8.0 torchvision==0.23.0
  uv pip install --python "$VDA_PY" numpy==1.26.4 einops==0.8.1 tqdm==4.67.1
fi
uv pip install --python "$VDA_PY" --no-deps opencv-python-headless==4.11.0.86 easydict==1.13
mkdir -p .tools/video-depth-models
VDA_FILE=.tools/video-depth-models/video_depth_anything_vits.pth
if ! echo "$VDA_SHA  $VDA_FILE" | sha256sum -c - >/dev/null 2>&1; then
  curl -fL --retry 3 --max-time 600 "https://huggingface.co/depth-anything/Video-Depth-Anything-Small/resolve/$VDA_MODEL_REV/video_depth_anything_vits.pth" -o "$VDA_FILE.part"
  echo "$VDA_SHA  $VDA_FILE.part" | sha256sum -c -
  mv "$VDA_FILE.part" "$VDA_FILE"
fi
"$VDA_PY" -c 'import torch,torchvision,numpy,cv2,einops,tqdm,easydict; import sys; sys.path.insert(0,".tools/video-depth-anything"); from video_depth_anything.video_depth import VideoDepthAnything'
"$VDA_PY" -c 'import json,sys; from pathlib import Path; Path(".tools/video-depth-models/ready.json").write_text(json.dumps(dict(sha256=sys.argv[1],revision=sys.argv[2],encoder="vits")))' "$VDA_SHA" "$VDA_REV"
echo 'Video Depth Anything Small 已就绪；未提交或重启服务。'
