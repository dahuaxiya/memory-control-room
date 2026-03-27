import csv,re,subprocess,time,json
from pathlib import Path
serial='emulator-5554'
out=Path('/Users/dxm/.openclaw/workspace/tmp/ui-unfollow-cn-20260315-0153')
out.mkdir(parents=True, exist_ok=True)
rows=list(csv.DictReader(open('/Users/dxm/.openclaw/workspace/tmp/xhs-candidate-docs-20260314-1803/xhs_beauty_candidates_top100_filtered.csv', encoding='utf-8-sig')))
keep={3,6,9,14,39,80}
# chinese-first targets: exclude keep and already-done english-like nicknames
english_done={'CooolKey','llsu','melody','RED-bb','Lvuuu','WhynotTV','Ella','TT','Ananda','kkios.'}
english_skip={'SurbLue','WMM💜','Yolanda'}
targets=[]
for i,r in enumerate(rows,1):
    name=r['nickname']
    if i in keep or name in english_done or name in english_skip:
        continue
    targets.append({'rank':i,'nickname':name})

def run(cmd):
    return subprocess.run(cmd, shell=True, capture_output=True, text=True)

def tap(x,y):
    run(f'adb -s {serial} shell input tap {x} {y}')

def dump(name):
    run(f'adb -s {serial} shell uiautomator dump /sdcard/window_dump.xml >/dev/null')
    run(f'adb -s {serial} pull /sdcard/window_dump.xml {out/name}.xml >/dev/null')
    return Path(out/f'{name}.xml').read_text(errors='ignore')

def find_all(xml, text):
    pts=[]
    for m in re.finditer(r'text="%s"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"' % re.escape(text), xml):
        pts.append(tuple(map(int,m.groups())))
    return pts

def center(b):
    return ((b[0]+b[2])//2, (b[1]+b[3])//2)

def ensure_search_page(xml):
    if '搜索已关注的人' in xml:
        return xml
    run(f'adb -s {serial} shell monkey -p com.xingin.xhs -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1')
    time.sleep(2)
    xml=dump('launch')
    me=find_all(xml,'我')
    if me:
        tap(*center(me[0])); time.sleep(2); xml=dump('me')
    follow=find_all(xml,'关注')
    if follow:
        tap(*center(follow[0])); time.sleep(3); xml=dump('following')
    return xml

def clear_search_if_needed(xml):
    cancel=find_all(xml,'取消')
    if cancel and '搜索已关注的人' not in xml:
        tap(*center(cancel[0])); time.sleep(1); xml=dump('cleared')
        return dump('after_clear')
    return xml

def open_search(xml):
    search=find_all(xml,'搜索已关注的人')
    if not search:
        return None
    tap(*center(search[0])); time.sleep(1)
    return dump('search_open')

def find_target_follow_button(xml, name):
    names=find_all(xml,name)
    follows=find_all(xml,'已关注')
    for nb in names:
        for fb in follows:
            if abs(fb[1]-nb[1]) < 70 or abs(fb[3]-nb[3]) < 70:
                return center(fb)
    return None

results=[]
xml=ensure_search_page(dump('start'))
for idx,t in enumerate(targets,1):
    name=t['nickname']
    xml=clear_search_if_needed(xml)
    xml=open_search(xml)
    if xml is None:
        results.append({'nickname':name,'ok':False,'reason':'no_search'})
        continue
    run(f'adb -s {serial} shell input text "{name}"')
    time.sleep(2)
    xml=dump(f'input-{idx}')
    if '没找到相关用户' in xml:
        results.append({'nickname':name,'ok':False,'reason':'not_found'})
        continue
    btn=find_target_follow_button(xml,name)
    if not btn:
        results.append({'nickname':name,'ok':False,'reason':'no_follow_button'})
        continue
    tap(*btn); time.sleep(1)
    xml=dump(f'after-follow-{idx}')
    confirm=find_all(xml,'不再关注')
    if not confirm:
        results.append({'nickname':name,'ok':False,'reason':'no_confirm'})
        continue
    tap(*center(confirm[0])); time.sleep(2)
    xml=dump(f'after-confirm-{idx}')
    results.append({'nickname':name,'ok':True})
    print('DONE', name)
# save
Path(out/'results.json').write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps(results, ensure_ascii=False))
