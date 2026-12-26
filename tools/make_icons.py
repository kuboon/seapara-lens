import pathlib
from PIL import Image, ImageDraw
S=pathlib.Path(__file__).resolve().parent.parent/'static'
n=1024; im=Image.new('RGB',(n,n),'#0d3f4a'); d=ImageDraw.Draw(im)
d.ellipse((330,400,700,640),fill='#ff7a59'); d.polygon([(660,520),(800,410),(800,630)],fill='#ff7a59')
d.ellipse((410,470,460,520),fill='#06232b')
for x,y,a,b in((190,190,1,1),(834,190,-1,1),(190,834,1,-1),(834,834,-1,-1)):
    d.line([(x+a*170,y),(x,y),(x,y+b*170)],fill='#f1f7f5',width=44,joint='curve')
for s in(180,512): im.resize((s,s),Image.LANCZOS).save(S/f'icon-{s}.png')
