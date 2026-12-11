"""Install the pinned, self-hosted browser speech model; no public service restart."""
import hashlib,json,pathlib,urllib.request
root=pathlib.Path('.tools/audio-smart');(root/'onnx').mkdir(parents=True,exist_ok=True)
files={
 'config.json':None,'generation_config.json':None,'preprocessor_config.json':None,
 'tokenizer.json':None,'tokenizer_config.json':None,'normalizer.json':None,
 'onnx/encoder_model_quantized.onnx':'2af4a414ca47aa30f61246017e5fe82b0a8d229281d1255ba666a2a7f6b84d19',
 'onnx/decoder_model_merged_quantized.onnx':'25e807a962b6349356d0ea5d0dfe530b7e5bf0e2a484aeca0359d03143faddd3',
}
for name,expected in files.items():
 path=root/name
 if not path.exists():
  temp=path.with_suffix(path.suffix+'.part')
  with urllib.request.urlopen('https://huggingface.co/onnx-community/whisper-tiny/resolve/ff4177021cc41f7db950912b73ea4fdf7d01d8e7/'+name,timeout=120) as response,temp.open('wb') as target:
   while chunk:=response.read(1024*1024):target.write(chunk)
  temp.rename(path)
 digest=hashlib.file_digest(path.open('rb'),'sha256').hexdigest()
 if expected and digest!=expected:raise RuntimeError('Model checksum mismatch: '+name)
 print(name,digest,flush=True)
(root/'ready.json').write_text(json.dumps({'model':'onnx-community/whisper-tiny','dtype':'q8','files':files}))
