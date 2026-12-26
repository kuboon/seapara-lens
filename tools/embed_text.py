"""種名を BioCLIP（初代）の文章側でベクトルにして static/embeddings.json に書く。
使い方: python tools/embed_text.py [--model hf-hub:imageomics/bioclip]"""
import argparse, base64, json, pathlib
import numpy as np, torch, open_clip
R = pathlib.Path(__file__).resolve().parent.parent
a = argparse.ArgumentParser(); a.add_argument('--model', default='hf-hub:imageomics/bioclip'); a = a.parse_args()
# BioCLIP の作者が使う80通りの言い回しから8つおきに選んだもの
TEMPLATES = ['a bad photo of a {}.', 'a cropped photo of the {}.', 'a drawing of a {}.', 'a pixelated photo of the {}.', 'a photo of the {}.', 'the origami {}.', 'a photo of the clean {}.', 'a sketch of the {}.', 'a photo of the small {}.', 'a dark photo of a {}.']
# TreeOfLife-10M（BioCLIP の学習データ）に載っている分類の書き方と英名
TOL = json.loads((R/'data/tol_names.json').read_text())
def groups(p):
    mine = f"{p['taxon']} with common name {p['en']}"
    official = [f'{t} with common name {c}' if c else t for t, c in TOL.get(p['sci'], [])] or [mine]
    return official, [mine]
model = open_clip.create_model(a.model).eval(); tok = open_clip.get_tokenizer('ViT-B-16')
prompts = json.loads((R/'data/prompts.json').read_text())
rows = []
with torch.no_grad():
    for p in prompts:
        t = sum(torch.nn.functional.normalize(torch.nn.functional.normalize(
            model.encode_text(tok([x.format(n) for n in g for x in TEMPLATES])), dim=-1).mean(0), dim=0) for g in groups(p))
        rows.append((t / t.norm()).numpy())
e = np.stack(rows).astype('<f4')
# BioCLIP の学習データから外されていた種は名前だけでは当たらないので、写真から作ったベクトルを足す
pv = json.loads((R/'data/photo_vectors.json').read_text())
for i, p in enumerate(prompts):
    if p['sci'] in pv['species']:
        v = e[i] + pv['weight'] * np.frombuffer(base64.b64decode(pv['species'][p['sci']]['data']), '<f4')
        e[i] = v / np.linalg.norm(v)
cal = {}
f = R/'data/calibration.json'
if f.exists(): cal = json.loads(f.read_text())
(R/'static/embeddings.json').write_text(json.dumps(dict(model=a.model, dim=e.shape[1], order=[p['sci'] for p in prompts], calibration=cal, data=base64.b64encode(e.tobytes()).decode())))
print(e.shape)
