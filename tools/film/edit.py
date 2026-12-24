"""Montage : plans + bruitages + musiques Lyria → tools/out/film/moto-coop.mp4   (python3 tools/film/edit.py [audio])
« audio » ne refait que la bande-son (son.m4a)."""
import subprocess, os, sys
O = 'tools/out/film/'
W, H, F = 1600, 900, 60
# (plan, durée, volume des bruitages, musique)
CUT = [
    ('titre', 4.2, 0, 'docks'),
    ('conteneurs', 4.4, 1.0, 'docks'),
    ('flammes', 3.3, 0.9, 'docks'),
    ('orage', 3.6, 0.9, 'docks'),
    ('coulee', 2.9, 0.9, 'docks'),
    ('duel', 4.6, 0.9, 'docks'),
    ('relais', 4.2, 1.0, 'coop'),
    ('dynamo', 3.4, 1.0, 'coop'),
    ('wagonnet', 3.4, 1.0, 'coop'),
    ('garage', 6.0, 0, 'garage'),
    ('photomaton', 4.4, 0, 'garage'),
    ('chute1', 2.7, 1.15, 'skyline'),
    ('chute2', 2.4, 1.15, 'skyline'),
    ('chute3', 3.0, 1.15, 'skyline'),
    ('fin', 6.8, 0, 'skyline'),
]
# seconde de départ dans chaque morceau : une mesure forte
START = {'docks': 20.0, 'coop': 8.0, 'garage': 15.0, 'skyline': 34.0}
run = lambda *a: subprocess.run(a, check=True)
if not os.path.exists(O + 'photomaton.mp4'):
    # léger zoom avant, calculé en grand pour ne pas trembler
    run('ffmpeg', '-y', '-v', 'error', '-loop', '1', '-framerate', str(F), '-t', '4.6', '-i', 'tools/film/photomaton.png', '-vf',
        f"scale=6400:-1:flags=lanczos,zoompan=z='1+0.055*on/{F}/4.6':x='(iw-iw/zoom)/2':y='(ih-ih/zoom)*0.42':d=1:s={W}x{H}:fps={F},format=yuv420p", '-c:v', 'libx264', '-crf', '14', '-preset', 'veryfast', O + 'photomaton.mp4')
args, vf, af, t = ['ffmpeg', '-y', '-v', 'error', '-stats'], [], [], 0.0
n = 0
marks = []
for (name, d, vol, song) in CUT:
    src = O + name + ('.mov' if os.path.exists(O + name + '.mov') else '.mp4')
    args += ['-t', str(d), '-i', src]
    vf.append(f'[{n}:v]fps={F},scale={W}:{H}:flags=lanczos,setsar=1,format=yuv420p,setpts=PTS-STARTPTS[v{n}]')
    if vol:
        af.append(f'[{n}:a]aresample=48000,asetpts=PTS-STARTPTS,volume={vol},afade=t=in:d=0.05,afade=t=out:st={d-0.12}:d=0.12,adelay={int(t*1000)}:all=1[s{n}]')
    marks.append((name, song, t, t + d))
    t += d
    n += 1
total = t
fx = ''.join(f'[s{i}]' for i, c in enumerate(CUT) if c[2])
# musiques : une plage par section, fondus croisés courts
songs = []
for name, song, a, b in marks:
    if songs and songs[-1][0] == song: songs[-1][2] = b
    else: songs.append([song, a, b])
X = 0.35
for k, (song, a, b) in enumerate(songs):
    a0 = max(0, a - X / 2)
    b0 = min(total, b + X / 2)
    args += ['-ss', str(START[song]), '-t', str(b0 - a0), '-i', f'public/assets/music/{song}.mp3']
    out = 2.2 if k == len(songs) - 1 else X
    af.append(f'[{n}:a]aresample=48000,volume=0.62,afade=t=in:d={0.6 if k == 0 else X},afade=t=out:st={b0-a0-out}:d={out},adelay={int(a0*1000)}:all=1[m{k}]')
    n += 1
mus = ''.join(f'[m{k}]' for k in range(len(songs)))
nfx = sum(1 for c in CUT if c[2])
af.append(f'{fx}amix=inputs={nfx}:normalize=0:duration=longest[fx]')
af.append(f'{mus}amix=inputs={len(songs)}:normalize=0:duration=longest[mus]')
# la musique s'efface un peu sous les moteurs et les chocs
# le compresseur s'arrête avec sa commande : on la prolonge, sinon la musique se coupe après le dernier bruitage
af.append(f'[fx]apad=whole_dur={total},asplit=2[fxa][fxb]')
af.append('[mus][fxb]sidechaincompress=threshold=0.09:ratio=2.6:attack=12:release=260[duck]')
af.append(f'[duck][fxa]amix=inputs=2:normalize=0:duration=longest,apad,atrim=0:{total},loudnorm=I=-15:TP=-1.5:LRA=9,aresample=48000[a]')
vf.append(''.join(f'[v{i}]' for i in range(len(CUT))) + f'concat=n={len(CUT)}:v=1:a=0,fade=t=in:d=0.5,fade=t=out:st={total-0.9}:d=0.9[v]')
args += ['-filter_complex', ';'.join(vf + af), '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'slow', '-crf', os.environ.get('CRF', '21'), '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-c:a', 'aac', '-b:a', '192k', O + 'moto-coop.mp4']
print(f'{total:.1f} s,', len(CUT), 'plans')
print('chapitres', [(round(a, 1), name) for name, song, a, b in marks])
if sys.argv[1:] == ['audio']:
    i = args.index('-filter_complex')
    run(*args[:i], '-filter_complex', ';'.join(af), '-map', '[a]', '-c:a', 'aac', '-b:a', '192k', O + 'son.m4a')
    sys.exit()
run(*args)
print(round(os.path.getsize(O + 'moto-coop.mp4') / 1e6, 1), 'Mo')
