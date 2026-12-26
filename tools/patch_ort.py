"""onnxruntime-web の wasm 用スクリプトを iPhone で動くように直す。
元のままだと1スレッドでも最大4GBの共有メモリを予約しようとし、iPhone の Safari では「Out of memory」で起動できない。
このモデルが実際に使うのは約192MBなので、512MBから順に小さくして予約する。
使い方: python tools/patch_ort.py node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs static/vendor/ort-wasm-512.js"""
import pathlib, sys
OLD = "new WebAssembly.Memory({initial:256,maximum:65536,shared:!0})"
NEW = ("(()=>{let e;for(const maximum of[8192,6144,4096])try{return new WebAssembly.Memory({initial:256,maximum,shared:!0})}"
       "catch(f){e=f}throw e})()")
s = pathlib.Path(sys.argv[1]).read_text()
assert s.count(OLD) == 1, "onnxruntime-web の版が変わり、直す場所が見つかりません"
pathlib.Path(sys.argv[2]).write_text(s.replace(OLD, NEW))
