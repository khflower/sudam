"""Build Sudam 5.3.7, packaging the new engines as sections sharing the old model."""
import json,hashlib,base64,zipfile,struct,shutil
from pathlib import Path
d=Path(__file__).resolve().parent
out=d.parent
site=out/'pages'
site.mkdir(exist_ok=True)
read=lambda f:(d/f).read_text(encoding='utf-8')
code=lambda f:base64.b64encode((d/f).read_bytes()).decode('ascii')
digest=lambda x:hashlib.sha256(x).hexdigest()
sets=json.loads(read('levels.json'))
assert sets and all(m in ['apex','plus'] and (m=='apex' or not n) and (n>=0 or n in (-3000,-10000))for m,n in sets)
weights=(d/'black.dat').read_bytes()+(d/'white.dat').read_bytes()
classic=(d/'sudam.wasm').read_bytes()
offset=classic.index(weights)
files=[]
def write(name,data):
 (site/name).write_bytes(data)
 files.append(name)
def section(variant):
 new=(d/variant/'max.wasm').read_bytes()
 i=new.index(weights)
 b=struct.pack('<III',offset,len(weights),i)+new[:i]+new[i+len(weights):]
 assert b[12:12+i]+classic[offset:offset+len(weights)]+b[12+i:]==new
 name='sudam-'+variant+'-'+digest(b)[:12]+'.bin'
 write(name,b)
 return name
modules={v:section(v) for v in sorted(set(['apex']+[m for m,n in sets]))}
ladder=read('ladder.js').replace('__EXTRA__',json.dumps(sets)).replace('__MODULES__',json.dumps(modules))
worker=read('worker.js').replace('__DATA_SIZE__',str((d/'rapfi.data').stat().st_size))
rpbase='rapfi-base-'+digest((d/'rapfi.wasm').read_bytes())[:12]+'.wasm'
game=read('game.js').replace('__RAPFI_WASM__',rpbase)
starts=json.loads(read('starts.json'))
assert len(starts)==236 and all(m[0]==112 and m[1] in (97,98)for m in starts)
n=20+len(sets)
terms='Rapfi — Copyright (C) 2022–2026 Rapfi developers\n'+read('../AUTHORS.txt')+'\n'+read('../LICENSE.txt')+'\nRapfi Networks\n'+read('CC0.txt')
opts=''.join(f'<option value="{j}">{j}단계</option>'for j in range(21,n+1))
page=read('layout.html').replace('__MAIN__',ladder+'\n'+worker+'\n'+game)
for a,b in [('__MORE__',opts),('__CAP__',str(n+1)),('__TOP__',str(n)),('__GUIDE__',code('apex/responses.wasm')),('__RUST__',code('rules.wasm')),('__GLUE__',read('rapfi.js')),('__LICENSE__',terms),('__STARTS__',json.dumps(starts,separators=(',',':'))),('__PRIVATE__','false'),('__BRAIN__',''),('__RAPBIN__',''),('__RAPDATA__','')]:
 page=page.replace(a,b)
write('index.html',page.encode('utf8'))
for name in ['sudam.wasm','rapfi.data','CC0.txt','../AUTHORS.txt','../LICENSE.txt','../README.md']:
 write(Path(name).name,(d/name).read_bytes())
write('.nojekyll',b'')
# Publish build inputs only. Match data and estimates stay outside the site.
src=['README.md','LICENSE.txt','AUTHORS.txt','rapfi-build.sh','rapfi-profile.cjs']
src+=['source/'+f for f in ['engine.rs','neural.rs','graph.rs','tests.rs','black.dat','white.dat','eval.bin','CC0.txt','ladder.js','worker.js','game.js','layout.html','starts.json','build.sh','package.py','levels.json','build-extra.sh']]
src+=['source/'+path.relative_to(d).as_posix()for v in ['apex','plus'] for path in sorted((d/v).glob('*.rs'))]
src+=[p.relative_to(out).as_posix() for p in sorted((out/'vendor').rglob('*')) if p.is_file() and '.git' not in p.parts and 'target' not in p.parts]
from studybuild import create_study
create_study(read,write,code,game)
src+=['source/studybuild.py']+['source/study/'+f.name for f in sorted((d/'study').glob('*')) if f.is_file() and f.suffix in ['.html','.js','.css']]
archive='Sudam-5.3.7-source.zip'
with zipfile.ZipFile(site/archive,'w',zipfile.ZIP_DEFLATED,compresslevel=2)as z:
 for f in src:z.write(out/f,f)
print('level count',n,'modules',modules,'base',digest(classic),'html',digest(page.encode()))

