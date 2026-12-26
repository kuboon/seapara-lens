"""BioCLIP（初代）画像側の int8 ONNX を取り、24MB ずつに分けて static/model に置く。
使い方: python tools/fetch_model.py [手元の.onnx]
Cloudflare は1ファイル25MB、GitHub は100MBまでなので分割する。"""
import hashlib, json, pathlib, sys, urllib.request
URL = 'https://huggingface.co/Virien/naturdex-bioclip-onnx/resolve/main/bioclip-image-int8.onnx'
R = pathlib.Path(__file__).resolve().parent.parent
if len(sys.argv) > 1: data = pathlib.Path(sys.argv[1]).read_bytes()
else: data = urllib.request.urlopen(URL).read()
out = R/'static/model'; out.mkdir(parents=True, exist_ok=True)
for f in out.glob('part-*.bin'): f.unlink()
sha = hashlib.sha256(data).hexdigest(); n = 24*1024*1024; parts = []
for i in range(0, len(data), n):
    b = data[i:i+n]; name = f'part-{i//n}-{sha[:8]}.bin'
    (out/name).write_bytes(b); parts.append(dict(file=name, bytes=len(b), sha256=hashlib.sha256(b).hexdigest()))
(out/'manifest.json').write_text(json.dumps(dict(version=sha[:12], bytes=len(data), sha256=sha, source=URL if len(sys.argv)<2 else pathlib.Path(sys.argv[1]).name, parts=parts), indent=1))
print(len(data), sha, len(parts))
