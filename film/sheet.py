# contact sheet: python film/sheet.py out.jpg cols frames...
import sys, subprocess
out, cols, *f = sys.argv[1:]; cols = int(cols); f.sort(key=lambda p: float(p.rsplit('-',1)[1][:-4]))
n = len(f); pos = '|'.join(f'{(i%cols)*800}_{(i//cols)*450}' for i in range(n))
subprocess.run(['ffmpeg','-y','-loglevel','error',*sum((['-i',p] for p in f),[]),'-filter_complex',''.join(f'[{i}]scale=800:450[a{i}];' for i in range(n))+''.join(f'[a{i}]' for i in range(n))+f'xstack=inputs={n}:layout={pos}:fill=black','-frames:v','1',out],check=True)
