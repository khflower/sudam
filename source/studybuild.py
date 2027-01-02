"""Build the independent study page, sharing Sudam's rule engine, board and Rapfi."""
from pathlib import Path
import hashlib,json
def create_study(read,write,code,game):
    def asset(stem,ext,data):
        name=stem+'-'+hashlib.sha256(data).hexdigest()[:12]+ext
        write(name,data)
        return name
    proof=asset('quintet','.wasm',(Path(__file__).parent/'quintet.wasm').read_bytes())
    engines={'base':asset('rapfi-base','.wasm',(Path(__file__).parent/'rapfi.wasm').read_bytes())}
    engines['v4']={}
    for stem,k in [('m','fast'),('t','portable'),('s','single'),('v4m','fast'),('v4t','portable')]:
        urls=engines['v4'] if stem.startswith('v4') else engines
        wasm=asset('rapfi-'+k,'.wasm',(Path(__file__).parent/(stem+'.wasm')).read_bytes())
        js=read(stem+'.js')
        if k=='single':
            engines['swasm']=wasm
            engines['sjs']=asset('rapfi-single','.js',('(function(){\n'+js+'\nself.RapfiFast=Rapfi})();').encode())
        else:
            urls[k]=asset('rapfi-'+k,'.js',(js+'\n'+read('study/mt-host.js').replace('__MTWASM__',wasm)).encode())
    worker=asset('study-worker','.js',(read('rapfi.js')+'\n'+(read('study/proofs.js')+'\n'+read('study/response.js')+'\n'+read('study/branch.js')+'\n'+read('study/worker.js')).replace('__ENGINES__',json.dumps(engines)).replace('__QUINTET__',proof)).encode())
    dbworker=asset('study-db','.js',read('study/dbworker.js').encode())
    template=read('study/index.html')
    layout=read('layout.html')
    logo=layout.split('<div class="brand">')[1].split('수담 <small>')[0]
    icon=layout.split('</style>')[1].split('</head>')[0]
    board=game[game.index('const texture='):game.index('function winningRun')]+game[game.index('function draw(){'):game.index(' if(checkInfo&&!checkInfo.found&&!busy)')]
    board=board.replace('tarDraw();','').replace('for(const i of winningRun())','for(const i of [])')
    board=board[:board.index(' for(const i of [])')]+' drawBadges();\n}'
    modules=['codec','storage','app','proofs','response','analysis','dialogs','database','boot']
    js='\n'.join(read('study/'+n+'.js') for n in modules).replace('__BOARD__',board).replace('__WORKER__',worker).replace('__DB_WORKER__',dbworker).replace('__RUST__',code('rules.wasm'))
    out=template.replace('__LOGO__',logo).replace('__ICON__',icon).replace('__CSS__',read('study/style.css')).replace('__JS__',js)
    write('isolate.js',read('study/isolate.js').encode())
    write('study.html',out.encode('utf-8'))
    write('privacy.html',read('study/privacy.html').encode('utf-8'))
