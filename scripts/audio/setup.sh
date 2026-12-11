#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
# Optional server-side inference runtime. npm start itself remains Node-only.
command -v uv >/dev/null || { echo '需要 uv 来安装隔离 Python 运行环境'; exit 1; }
command -v ffmpeg >/dev/null || { echo '需要 ffmpeg'; exit 1; }
# Deployment mounts the project, not the host's ~/.local/share/uv interpreter.
# Bundle the base interpreter as well as site-packages and point pyvenv.cfg at it.
if [ ! -x .tools/audio-python/bin/python3.11 ]; then
  uv python install 3.11
  AUDIO_PY=$(uv python find --managed-python 3.11)
  AUDIO_PREFIX=$("$AUDIO_PY" -c 'import sys; print(sys.base_prefix)')
  cp -a "$AUDIO_PREFIX" .tools/audio-python
fi
uv venv --python "$PWD/.tools/audio-python/bin/python3.11" --allow-existing .tools/audio-separator
PY=.tools/audio-separator/bin/python
uv pip install --python "$PY" --index-url https://download.pytorch.org/whl/cpu torch==2.8.0 torchvision==0.23.0
uv pip install --python "$PY" 'numpy<2' setuptools wheel cython
uv pip install --python "$PY" --no-build-isolation 'audio-separator[cpu]==0.30.2'
mkdir -p .tools/audio-models
OMP_NUM_THREADS=4 "$PY" src/pipeline/audio-worker.py --prepare --output .tools/audio-models --models .tools/audio-models
echo '音源分离推理环境已安装；不会提交或重启服务。'
