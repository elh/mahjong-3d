"""Generate seamless material maps and a world-space daylight mask.
Uses NumPy and Pillow. No source photography or external textures.
"""
from pathlib import Path
from math import pi, sin, cos
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

out = Path(__file__).resolve().parents[1] / "public" / "morning"
out.mkdir(exist_ok=True, parents=True)
rng = np.random.default_rng(501)
N = 1024
y,x = np.mgrid[0:N,0:N].astype('f') / N


def noise(w, h=None):
    """Bicubic periodic noise with a two-cell guard around the repeating unit."""
    h = h or w
    a = rng.normal(size=(h,w)).astype('f')
    return np.array(Image.fromarray(np.pad(a,2,mode='wrap')).resize(
        (N,N), Image.Resampling.BICUBIC, box=(2,2,w+2,h+2)))


def mono(values):
    return Image.fromarray(np.uint8(np.clip(values*255, 0, 255)))


# Dense, short, randomly directed fibres on a mottled wool base.
base = .5 + .028*noise(5) + .035*noise(24) + .044*noise(80)
base += .056*noise(223) + .086*noise(654) + .05*noise(N)
fabric = mono(base)
pen = ImageDraw.Draw(fabric)
for i in range(111000):
    u,v = rng.uniform(0,N,2)
    angle = rng.normal(-.51, .99)
    length = rng.uniform(1,6)
    pen.line((u,v,u+length*cos(angle),v+length*sin(angle)),int(rng.uniform(55,201)))
fabric.save(out/'wool.jpg',quality=93)

# Quarter-sawn maple grain, radial growth rings and fine longitudinal pores.
t = y + .005*noise(4,8) + .003*noise(9,20) + .0006*noise(45,74)
rings = (t*42 + noise(2,23)*.28) * 2*pi
wood = .58 + .06*noise(4,13) + .04*noise(12,70) + .043*noise(22,270)
wood += .04*np.sin(rings) - .17*((.5+.5*np.cos(rings))**8) + .034*noise(220,740)
wood -= np.maximum(0,noise(47,480)-1.12)*.16
mono(wood).save(out/'maple.jpg',quality=93)

# Patterned glass and the blurred silhouettes of foliage at a window.
X,Z = (x-.5)*10, (.5-y)*10
across = -.78*X+.626*Z
along = .626*X+.78*Z
ripple = .014*noise(24)+.012*noise(69)+.009*noise(205)
u = across + ripple
def edge(x,d=.078):
    return .5+.5*np.tanh(x/d)
sun = edge(u+1.20)*edge(1.28-u)
sun -= .86*edge(u-.74,.055)*edge(.895-u,.055)
sun += .53*edge(u+1.51)*edge(-1.34-u)
sun *= edge(3.0-along-.29*u,.23) * edge(along+3.75+.3*u,.16)
sun *= 1-.60*edge(along+.29*u+2.44)*edge(-along-.29*u-2.19)
canopy = Image.new('L',(N,N))
pen = ImageDraw.Draw(canopy)
for ox,oy in [(312,247),(460,138),(725,704),(349,665),(828,588),(488,502),(132,427)]:
    for branch in range(6):
        a = rng.uniform(-pi,pi)
        for i in range(9):
            bx = ox + cos(a)*i*11
            by = oy + sin(a)*i*11
            direction = a+(-1)**i*rng.uniform(.5,1.42)
            l = rng.uniform(12,47)
            w = rng.uniform(4,11)
            pts = [(bx + cos(direction)*l*(.5+.5*cos(t))-sin(direction)*w*sin(t),
                    by + sin(direction)*l*(.5+.5*cos(t))+cos(direction)*w*sin(t)) for t in np.arange(0,6.28,.42)]
            pen.polygon(pts,fill=int(rng.uniform(102,234)))
foliage = np.array(canopy.filter(ImageFilter.GaussianBlur(7.5)))/255
caustic = .94 + .042*noise(96)+.043*noise(201)+.026*noise(467)
sun *= (1-1.16*foliage)*caustic
# Refraction from the embossed glass in the upper sash.
sheen = abs(noise(42) + .4*noise(116))
sun *= .82 + .28*np.exp(-sheen*1.8) + .082*noise(58) + .082*noise(160)
sun += .24*edge(u-1.25)*edge(1.88-u)*edge(along+3.1,.5)*edge(.05-along,.27)*(1-foliage)
sun += .31*edge(-u-1.6)*edge(u+2.2)*edge(along-1.8,.5)
mono(sun).save(out/'sun.jpg',quality=93)

# Polished terrazzo in the distance. Soft focus is baked into the chips.
floor = Image.new('RGB',(N,N),'#c9bba7')
pen=ImageDraw.Draw(floor)
chips=['#f0dec1','#eddfc0','#9b9380','#e1d4c3','#928d7e','#564d42','#81958e','#ab6449','#f7eddc']
for i in range(6400):
    cx,cy = rng.uniform(0,N,2)
    radius = rng.uniform(2,16)
    angles = sorted(rng.uniform(0,pi*2,rng.integers(5,10)))
    points = [(cx+radius*cos(t)*rng.uniform(.6,1.1),cy+radius*sin(t)*rng.uniform(.6,1.2)) for t in angles]
    color=rng.choice(chips)
    for dx in ([0,N] if cx<20 else [0,-N] if cx>N-20 else [0]):
        for dy in ([0,N] if cy<20 else [0,-N] if cy>N-20 else [0]):
            pen.polygon([(xx+dx,yy+dy) for xx,yy in points],fill=color)
# Filter across each repeat boundary to keep the defocus continuous.
pad = 32
wrapped = Image.fromarray(np.pad(np.asarray(floor), ((pad,pad),(pad,pad),(0,0)), mode='wrap'))
stone = wrapped.filter(ImageFilter.GaussianBlur(7)).crop((pad,pad,pad+N,pad+N))
stone.resize((512,512)).save(out/'terrazzo.jpg',quality=87)
