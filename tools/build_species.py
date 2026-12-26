"""data/*.psv から static/species.json（アプリ用）と data/prompts.json（ベクトル化用）を作る。"""
import json, pathlib
R = pathlib.Path(__file__).resolve().parent.parent
def rows(name):
    for l in (R/'data'/name).read_text().splitlines():
        if l and not l.startswith('#'): yield l.split('|')
fam = {f:(p,c,o) for fs,p,c,o in rows('families.psv') for f in fs.split()}
src = json.loads((R/'data/sources.json').read_text())
KIND = {'Mammalia':'ほ乳類','Aves':'鳥','Reptilia':'は虫類','Amphibia':'両生類','Actinopterygii':'魚','Elasmobranchii':'サメ・エイ','Holocephali':'サメ・エイ','Myxini':'魚'}
KIND_P = {'Cnidaria':'クラゲ','Ctenophora':'クラゲ','Arthropoda':'エビ・カニ','Mollusca':'貝・イカ・タコ','Echinodermata':'ウニ・ヒトデ','Porifera':'その他','Ochrophyta':'海藻'}
out, prompts = [], []
seen=set()
def key(s): 
    for k in s.split(','): assert k in src, k
    return s.split(',')
for ja,sci,en,f,tier,area,s,year,note in rows('species.psv'):
    p,c,o = fam[f]; genus,ep = sci.split(' ',1)
    assert sci not in seen, sci; seen.add(sci)
    king = 'Chromista' if p=='Ochrophyta' else 'Animalia'
    out.append(dict(ja=ja,sci=sci,en=en,kind=KIND.get(c) or KIND_P[p],tier=tier,area=area,src=key(s),year=int(year),note=note))
    prompts.append(dict(sci=sci,en=en,taxon=' '.join([king,p,c,o,f,genus,ep]),group=False))
for ja,sci,en,tax,area,s,year in rows('groups.psv'):
    k = {'Cnidaria':'その他'}.get(tax.split()[1]) or KIND.get(tax.split()[2]) or KIND_P[tax.split()[1]]
    out.append(dict(ja=ja,sci=sci,en=en,kind=k,tier='G',area=area,src=key(s),year=int(year),note='種までは分からない分類'))
    prompts.append(dict(sci=sci,en=en,taxon=tax,group=True))
(R/'static').mkdir(exist_ok=True)
(R/'static/species.json').write_text(json.dumps(dict(species=out,sources=src),ensure_ascii=False,separators=(',',':')))
(R/'data/prompts.json').write_text(json.dumps(prompts,ensure_ascii=False,indent=0))
from collections import Counter
print(len(out), Counter(x['tier'] for x in out), Counter(x['kind'] for x in out))
