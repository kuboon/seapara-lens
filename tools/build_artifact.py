"""claude.ai のページとして試すための版を作る。オフライン用の部品を外し、案内文を差し替える。
使い方: python tools/build_artifact.py 出力先"""
import pathlib, shutil, sys
R = pathlib.Path(__file__).resolve().parent.parent; out = pathlib.Path(sys.argv[1])
shutil.copytree(R/'static', out, ignore=shutil.ignore_patterns('sw.js', '_headers', 'app.webmanifest', 'icon-512.png'))
p = out/'index.html'; s = p.read_text()
def r(a, b):
    global s
    assert s.count(a) == 1, a
    s = s.replace(a, b)
r('</title>', '</title>\n<meta name="claude:search" content="スマホのカメラを水槽や動物に向けると、八景島シーパラダイスにいる生き物の名前の候補を出す道具。写真を選んで調べることもできる。画像の判定は端末の中で行い、見分けられる151種の一覧も見られる。水族館の生き物図鑑カメラ。">')
r('<link rel="manifest" href="./app.webmanifest">\n', '')
r('Wi-Fi のあるところで一度だけ済ませれば、館内では通信なしで使えます。', 'Wi-Fi のあるところで一度だけ済ませてください。')
i = s.index('  <p class="small">iPhone では'); j = s.index('</p>', i) + 5
s = s[:i] + '  <p class="small">これは試用版です。判定は端末の中で行いますが、ページを開くときには通信が要ります。カメラは iPhone の Safari で開くと使えます。</p>\n' + s[j:]
p.write_text(s)
a = out/'app.js'; t = a.read_text(); i = t.index('  if ("serviceWorker" in navigator)'); j = t.index('  }\n', i) + 4; a.write_text(t[:i] + t[j:])
