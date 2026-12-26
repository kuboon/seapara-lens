# 使っているもの

| もの | 置き場 | ライセンス |
|---|---|---|
| BioCLIP（Imageomics Institute）の画像側を ONNX の int8 にした [Virien/naturdex-bioclip-onnx](https://huggingface.co/Virien/naturdex-bioclip-onnx) | `static/model/` | MIT（`bioclip-LICENSE.txt`） |
| BioCLIP の文章側で作った種名のベクトル | `static/embeddings.json` | MIT（同上） |
| ONNX Runtime Web 1.31.1（Microsoft）。`ort-wasm-512.js` はメモリの予約を小さくする変更を加えたもの | `static/vendor/` | MIT（`onnxruntime-LICENSE.txt`、`onnxruntime-ThirdPartyNotices.txt`） |
| Pillow の縮小の計算を JavaScript に書き直したもの | `static/preprocess.js` | MIT-CMU（`pillow-LICENSE.txt`） |
| TreeOfLife-10M の分類名と英名 | `data/tol_names.json` | CC0 1.0 |
| [Rare Species](https://huggingface.co/datasets/imageomics/rare-species) データセットの写真95枚から計算した平均のベクトル。写真は入っていない | `data/photo_vectors.json` | 写真ごとの作者とライセンスは `data/photo_credits.csv` |

BioCLIP: Stevens et al., "BioCLIP: A Vision Foundation Model for the Tree of Life", CVPR 2024.
