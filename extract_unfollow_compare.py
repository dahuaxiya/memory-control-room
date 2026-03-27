from mitmproxy.io import FlowReader
from mitmproxy import http
from pathlib import Path
import json
capture=Path('/Users/dxm/.openclaw/workspace/tmp/mitm-live-20260315-unfollow/live_unfollow.mitm')
recs=[]
with capture.open('rb') as fp:
    for flow in FlowReader(fp).stream():
        if not isinstance(flow, http.HTTPFlow):
            continue
        req=flow.request
        if req.host=='edith.xiaohongshu.com' and '/api/sns/v1/user/unfollow' in req.path:
            h=dict(req.headers.items(multi=False))
            keep={k:v for k,v in h.items() if k.lower() in ['x-b3-traceid','xy-common-params','user-agent','shield','referer','accept']}
            recs.append({
                'url': req.pretty_url,
                'headers': keep,
                'status': flow.response.status_code if flow.response else None,
                'resp': flow.response.get_text(strict=False)[:2000] if flow.response else ''
            })
print('unfollow_count', len(recs))
for i,r in enumerate(recs[-10:],1):
    print('\n=== unfollow', i, '===')
    print(r['url'])
    print(json.dumps(r['headers'], ensure_ascii=False, indent=2))
    print(r['resp'])
Path('/Users/dxm/.openclaw/workspace/tmp/mitm-live-20260315-unfollow/unfollow_compare.json').write_text(json.dumps(recs, ensure_ascii=False, indent=2))
