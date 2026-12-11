#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
if [ ! -x .tools/video-depth-runtime/bin/python ] || [ ! -f .tools/video-depth-models/video_depth_anything_vits.pth ]; then
  bash scripts/depth/setup.sh
fi
# Build-time tools only. The Node service never invokes these for user tasks.
uv pip install --python .tools/video-depth-runtime/bin/python onnx==1.22.0 onnxruntime==1.29.0
.tools/video-depth-runtime/bin/python scripts/depth/export-browser.py
.tools/video-depth-runtime/bin/python scripts/depth/check-browser-model.py
printf '%s\n' '浏览器深度模型已生成到 .tools/video-depth-browser；随部署复制该目录，无需生产 Python。'
