"""BioCLIP の学習から外されていた5種に足す、写真の画像ベクトルを作る。
写真は Rare Species データセット（imageomics/rare-species）の1つの分割だけから取り、写真そのものは残さない。
使い方: python tools/photo_vectors.py rare_5.parquet licenses.csv bioclip-image-int8.onnx"""
import base64, csv, io, json, pathlib, sys
import numpy as np, onnxruntime as ort, pandas as pd
from open_clip.transform import image_transform
from PIL import Image
R = pathlib.Path(__file__).resolve().parent.parent
SPECIES = ["Sphyrna lewini", "Galeocerdo cuvier", "Carcharhinus melanopterus", "Negaprion acutidens", "Carettochelys insculpta"]
d = pd.read_parquet(sys.argv[1])
lic = {r["rarespecies_id"]: r for r in csv.DictReader(open(sys.argv[2]))}
net = ort.InferenceSession(sys.argv[3]); name = net.get_inputs()[0].name
pre = image_transform(224, is_train=False)
unit = lambda a: a / np.linalg.norm(a, axis=-1, keepdims=True)
def vec(im): return net.run(None, {name: pre(Image.open(io.BytesIO(im["bytes"])).convert("RGB"))[None].numpy()})[0][0]
img = next(c for c in d.columns if isinstance(d[c].iloc[0], dict))
rid = next(c for c in d.columns if c in ("rarespecies_id", "__index_level_0__"))
free = d[rid].map(lambda i: lic[i]["license_name"].startswith("cc-") and "-nc" not in lic[i]["license_name"] and "-nd" not in lic[i]["license_name"])
own = d[d.sciName.isin(SPECIES)]
base = d[~d.sciName.isin(SPECIES) & d["class"].isin(["Actinopterygii", "Chondrichthyes"]) & free]
print(len(own), len(base), own[rid].map(lambda i: lic[i]["license_name"]).value_counts().to_dict())
# 引く平均は、魚とサメ・エイを半分ずつ。種ごとに平均してから合わせる
bv = unit(np.stack([vec(i) for i in base[img]]))
def side(c):
    m = (base["class"] == c).values
    return np.mean([unit(bv[m & (base.sciName == s).values].mean(0)) for s in base.sciName[m].unique()], 0)
mean = (side("Actinopterygii") + side("Chondrichthyes")) / 2
out, credits = {}, []
for s in SPECIES:
    q = own[own.sciName == s]
    v = (unit(np.stack([vec(i) for i in q[img]]).mean(0)) - mean).astype("<f4")
    out[s] = {"n": len(q), "data": base64.b64encode(v.tobytes()).decode()}
for use, q in (("種", own), ("平均", base)):
    for i, s in zip(q[rid], q.sciName):
        c = lic[i]; credits.append([use, s, c["copyright_owner"], c["license_name"], c["license_link"], c["medium_source_url"]])
note = "BioCLIP の学習から外されていた5種。Rare Species データセットの写真の画像ベクトルの平均から、ほかの魚とサメ・エイの平均を引いたもの"
(R/"data/photo_vectors.json").write_text(json.dumps({"weight": 0.25, "note": note, "species": out}, ensure_ascii=False, indent=1))
with open(R/"data/photo_credits.csv", "w", newline="") as f:
    w = csv.writer(f); w.writerow(["use", "species", "copyright_owner", "license", "license_url", "source_url"]); w.writerows(credits)
