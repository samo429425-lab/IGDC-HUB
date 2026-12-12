#!/usr/bin/env python3
"""Publish the legacy MARU feed from the existing public GitHub Release asset.
No executable is run. Keep the old feed intact on any failed validation.
"""
import hashlib, json, os, re, struct, sys, tempfile, urllib.request, zipfile, io, mmap, time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REPO = 'samo429425-lab/IGDC-HUB'
TAG = 'v1.0.0'
NAME = 'maru-media-player-setup.exe'
ASSET_URL = f'https://github.com/{REPO}/releases/download/{TAG}/{NAME}'
API_URL = f'https://api.github.com/repos/{REPO}/releases/tags/{TAG}'
FEED = 'maru-media-player-update.json'
PAGE = 'https://igdcglobal.com/maru-update.html'
CHANNEL = 'windows-stable'
LIMIT = 512 * 1024 * 1024
LANGS = 'ko en zh zht ja es fr de ru pt it ar vi th id hi tr fa bn ur sw ta hu ms nl pl sv tl uk uz'.split()
SEED = 'scripts/maru-update-seed-35.0.2.json'
SEED_NEXT = 'scripts/maru-update-seed-35.0.3.json'

def require(ok, msg):
    if not ok: raise ValueError(msg)

def version(v):
    require(isinstance(v, str) and re.fullmatch(r'(?:0|[1-9]\d{0,3})\.(?:0|[1-9]\d?)\.(?:0|[1-9]\d?)', v), 'Invalid MARU version')
    return tuple(map(int,v.split('.')))

def build(v):
    a,b,c=version(v)
    return a*10000+b*100+c

def read_small(z, name, limit=8*1024*1024):
    item=z.getinfo(name)
    require(item.file_size<=limit, f'Oversized {name}')
    return z.read(item).decode('utf-8')

def inspect_exe(path):
    """Current MARU installers have a PE prefix, embedded ZIP and trailing data."""
    with open(path,'rb') as f, mmap.mmap(f.fileno(),0,access=mmap.ACCESS_READ) as m:
        require(0<len(m)<=LIMIT and m[:2]==b'MZ', 'Not a supported Windows installer')
        low=max(0,len(m)-16*1024*1024)
        end=m.rfind(b'PK\x05\x06',low)
        while end>=low:
            if end+22<=len(m):
                comment=struct.unpack_from('<H',m,end+20)[0]
                boundary=end+22+comment
                if boundary<=len(m):
                    try:
                        # Bounded copy: excludes the installer's trailing overlay.
                        z=zipfile.ZipFile(io.BytesIO(m[:boundary]))
                    except zipfile.BadZipFile: pass
                    else:
                        with z:
                            if 'resources/app/package.json' in z.namelist():
                                require(len(z.namelist())==len(set(z.namelist())), 'Duplicate archive entries')
                                require(sum(i.file_size for i in z.infolist()) <= 2*1024**3, 'Archive expansion too large')
                                pkg=json.loads(read_small(z,'resources/app/package.json',1024*1024))
                                require(pkg.get('name')=='maru-media-player' and pkg.get('build',{}).get('appId')=='com.igdcglobal.maruplayer','Unexpected product')
                                v=pkg.get('version'); b=build(v)
                                main=read_small(z,'resources/app/main.js')
                                require(re.findall(r"\bconst MARU_UPDATE_CURRENT_VERSION\s*=\s*['\"]([^'\"]+)['\"]\s*;", main)==[v], 'App and update version differ')
                                require(re.findall(r'\bconst MARU_UPDATE_CURRENT_BUILD\s*=\s*(\d+)\s*;', main)==[str(b)], 'App and update build differ')
                                require("https://igdcglobal.com/maru-media-player-update.json" in main, 'Unexpected update endpoint')
                                html=read_small(z,'resources/app/app/index.html')
                                # Guard for this distribution lineage, not a general license audit.
                                for id_ in ('maruAiDubbingSection','maruAiProPaymentBtn'):
                                    tags=re.findall(r'<[\w-]+\b[^>]*\bid\s*=\s*[\'"]'+id_+r'[\'"][^>]*>',html,re.I)
                                    require(len(tags)==1 and re.search(r'\bhidden\b',tags[0],re.I) and re.search(r'display\s*:\s*none\s*!important',tags[0],re.I), f'Public distribution guard failed: {id_}')
                                renderer=read_small(z,'resources/app/assets/scripts/app.js')
                                require(re.search(r"if\s*\(\s*action\s*===\s*'ai-dubbing-generate'\s*\|\|[^;]+?'ai-dubbing-original'\s*\)\s*return\s*;",renderer), 'Public distribution guard failed: dubbing action dispatch')
                                require(z.testzip() is None,'Installer archive CRC failed')
                                return v,b
            end=m.rfind(b'PK\x05\x06',low,end)
    raise ValueError('Unsupported MARU installer layout: no readable embedded package; keep current feed')

def parse_release(body,v):
    """Version-bound notes: MARU Windows x.y.z followed by ko:/en:/etc lines."""
    body=body or ''
    matches=list(re.finditer(r'^\s*(?:#{1,6}\s*)?MARU Windows (\d+\.\d+\.\d+)\s*$',body,re.M|re.I))
    selected=[(i,m) for i,m in enumerate(matches) if m.group(1)==v]
    if not selected:return None
    require(len(selected)==1,'Duplicate release notes for version')
    i,m=selected[0]; section=body[m.end():matches[i+1].start() if i+1<len(matches) else len(body)]
    notes={}
    for line in section.splitlines():
        entry=re.fullmatch(r'\s*(?:[-*]\s+)?([a-z]{2,3})\s*:\s*(.+?)\s*',line,re.I)
        if not entry:continue
        lang=entry.group(1).lower(); value=entry.group(2).strip()
        if lang not in LANGS:continue
        require(lang not in notes and 0<len(value)<=1600 and not any(ord(c)<32 for c in value), 'Invalid/duplicate release note')
        notes[lang]=value
    require('ko' in notes or 'en' in notes,'Version-specific release notes need ko: or en:')
    # Legacy players use .en as fallback. If only Korean is supplied, show that
    # text rather than fabricate a translation.
    notes.setdefault('en',notes.get('ko'))
    return notes

def select_notes(seed,old,body,v,digest):
    supplied=parse_release(body,v)
    if supplied:
        # For the exact seeded release, keep its reviewed 30 translations; only
        # overlay supplied translations if the meaning is intentionally unchanged.
        if seed.get('latestVersion')==v and seed.get('sha256')==digest and supplied=={k:seed['releaseNotes'][k] for k in supplied if k in seed['releaseNotes']}:
            return dict(seed['releaseNotes'])
        return supplied
    if seed.get('latestVersion')==v and seed.get('sha256')==digest:return dict(seed['releaseNotes'])
    if old.get('latestVersion')==v and old.get('sha256')==digest and isinstance(old.get('releaseNotes'),dict):return dict(old['releaseNotes'])
    raise ValueError(f'No release notes for {v}; add MARU Windows {v} and ko:/en: in Release description')

def make_feed(current,seed,v,b,digest,body,asset):
    old=current['windows']; oldv=old['latestVersion']; oldb=old['latestBuild']
    require(old.get('channel')==CHANNEL and old.get('fileName')==NAME,'Unexpected current feed format')
    require(oldb==build(oldv) and b==build(v),'Inconsistent build numbers')
    require(isinstance(digest,str) and re.fullmatch(r'[a-f0-9]{64}',digest),'Invalid installer hash')
    require(version(v)>=version(oldv),'Refusing a downgrade')
    if v==oldv:
        require(digest==old.get('sha256'),'Same version with different installer: increment MARU version/build first')
    notes=select_notes(seed,old,body,v,digest)
    require('en' in notes and all(k in LANGS and isinstance(x,str) and 0<len(x)<=1800 for k,x in notes.items()),'Invalid notes')
    result=dict(current); result['windows']={**old,'channel':CHANNEL,'latestVersion':v,'latestBuild':b,'fileName':NAME,'downloadPage':PAGE,'sha256':digest,'releaseNotes':notes,'sourceAsset':asset}
    require(len(json.dumps(result,ensure_ascii=False).encode())<256*1024,'Feed exceeds old client size limit')
    return result

def github_release(token):
    h={'Accept':'application/vnd.github+json','User-Agent':'IGDC-MARU-update-sync','X-GitHub-Api-Version':'2022-11-28'}
    if token:h['Authorization']='Bearer '+token
    with urllib.request.urlopen(urllib.request.Request(API_URL,headers=h),timeout=30) as r:
        require(r.geturl()==API_URL,'Unexpected API redirect')
        data=json.loads(r.read(4*1024*1024))
    require(data.get('tag_name')==TAG and data.get('draft') is False and data.get('prerelease') is False,'Release is not public stable')
    items=[a for a in data.get('assets',[]) if a.get('name')==NAME]
    require(len(items)==1,'Expected exactly one public installer')
    a=items[0]; require(a.get('state')=='uploaded' and a.get('browser_download_url')==ASSET_URL,'Asset is not ready')
    require(isinstance(a.get('size'),int) and 0<a['size']<=LIMIT and isinstance(a.get('id'),int) and isinstance(a.get('updated_at'),str),'Invalid asset metadata')
    d=a.get('digest') or ''
    require(not d or re.fullmatch(r'sha256:[0-9a-f]{64}',d),'Invalid API digest')
    return {'id':a['id'],'updatedAt':a['updated_at'],'size':a['size'],'digest':d},data.get('body') or ''

def download(path,asset):
    req=urllib.request.Request(ASSET_URL,headers={'User-Agent':'IGDC-MARU-update-sync','Accept':'application/octet-stream'})
    digest=hashlib.sha256(); count=0
    with urllib.request.urlopen(req,timeout=60) as r, open(path,'wb') as f:
        require(r.geturl().startswith('https://'),'Non-HTTPS asset download')
        while True:
            buf=r.read(1024*1024)
            if not buf:break
            count+=len(buf); require(count<=asset['size']<=LIMIT,'Unexpected asset length'); digest.update(buf);f.write(buf)
    require(count==asset['size'],'Incomplete installer download')
    hex_=digest.hexdigest(); require(not asset['digest'] or asset['digest']=='sha256:'+hex_,'GitHub asset digest mismatch')
    return hex_

def run(root=ROOT):
    f=root/FEED; current=json.loads(f.read_text(encoding='utf-8')); seed=json.loads((root/SEED).read_text(encoding='utf-8'))['windows']; old=current['windows']
    token=os.environ.get('GH_TOKEN',''); asset,body=github_release(token)
    if asset==old.get('sourceAsset') and (not asset['digest'] or asset['digest']=='sha256:'+old.get('sha256','')):
        # No re-download of the ~200 MB file on each scheduled poll.
        v=old['latestVersion']; b=old['latestBuild']; digest=old['sha256']
    else:
        with tempfile.TemporaryDirectory() as temp:
            exe=Path(temp)/NAME; digest=download(exe,asset); v,b=inspect_exe(exe)
    # Initial rollout must not report success against the still-old installer.
    minimum=seed['latestVersion']
    require(version(v)>=version(minimum), f'Public installer is still {v}; replace it with {minimum} or newer before announcing')
    seeds=[seed, json.loads((root/SEED_NEXT).read_text(encoding='utf-8'))['windows']]
    for reviewed in seeds:
        if reviewed['latestVersion']==v:
            require(digest==reviewed['sha256'], f'Public {v} installer is not the reviewed distribution file')
            seed=reviewed
            break
    result=make_feed(current,seed,v,b,digest,body,asset)
    again,again_body=github_release(token)
    require((again,again_body)==(asset,body),'Release changed during validation; retry later')
    if result==current:print(f'MARU {v}: unchanged');return False
    tmp=f.with_name(f.name+'.tmp')
    tmp.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8');os.replace(tmp,f)
    print(f'MARU {v} ({b}) verified; {digest}; notes: {len(result["windows"]["releaseNotes"])}')
    return True

def verify_live(root=ROOT, attempts=12, pause=25):
    expected=json.loads((root/FEED).read_text(encoding='utf-8'))['windows']
    for n in range(attempts):
        try:
            base='https://igdcglobal.com/'
            def get(name,limit,query=None,agent='IGDC-MARU-update-sync'):
                url=base+name+'?'+(query if query is not None else 'verify='+str(time.time_ns()))
                headers={'User-Agent':agent,'Cache-Control':'no-cache','Pragma':'no-cache','Accept':'application/json' if name==FEED else 'text/html'}
                with urllib.request.urlopen(urllib.request.Request(url,headers=headers),timeout=15) as r:
                    require(r.geturl().startswith(base),'Unexpected live origin')
                    if name==FEED:
                        require('no-store' in r.headers.get('Cache-Control','').lower(), 'Public update feed lacks no-store cache policy')
                    raw=r.read(limit+1); require(len(raw)<=limit,'Oversized live response'); return raw
            live=json.loads(get(FEED,256*1024))['windows']
            fields=('channel','latestVersion','latestBuild','sha256','fileName','downloadPage','releaseNotes')
            require(all(live.get(k)==expected.get(k) for k in fields),'Netlify feed is not synchronized yet')
            # Verify the exact query and user-agent used by the deployed 35.0.1 client.
            # A successful cache-busted probe alone cannot prove that older clients see the new feed.
            legacy_query=f'channel={CHANNEL}&day={int(time.time()//86400)}'
            legacy=json.loads(get(FEED,256*1024,legacy_query,'MARU-Media-Player/35.0.1'))['windows']
            require(all(legacy.get(k)==expected.get(k) for k in fields),'Legacy client URL still returns stale or incompatible update information')
            for client in ('35.0.2','35.0.3'):
                exact=json.loads(get(FEED,256*1024,f'channel={CHANNEL}&t={int(time.time()*1000)}',f'MARU-Media-Player/{client}'))['windows']
                require(all(exact.get(k)==expected.get(k) for k in fields), f'{client} client URL returns stale update information')
            if expected.get('downloadPage')==PAGE:
                page=get('maru-update.html',128*1024).decode('utf-8')
                require('Checking verified update information' in page and '/maru-media-player-update.json?t=' in page,'Dynamic update page not live yet')
            print('Live feed verified:',live['latestVersion']);return
        except Exception as exc:
            print(f'Live verification {n+1}/{attempts}: {exc}',flush=True)
            if n+1<attempts:time.sleep(pause)
    raise ValueError('GitHub feed may be committed but public Netlify deployment is not verified. Check Netlify deployment status; retry workflow.')

if __name__=='__main__':
    try:
        if sys.argv[1:]==['--verify-live']:verify_live()
        elif not sys.argv[1:]:run()
        else:raise ValueError('Unknown argument')
    except Exception as exc:print(f'MARU update not published: {exc}',file=sys.stderr);sys.exit(1)
