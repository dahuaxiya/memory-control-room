from mitmproxy.io import FlowReader
from mitmproxy import http
from pathlib import Path
from urllib.parse import urlparse, parse_qs
import json
capture=Path('/Users/dxm/.openclaw/workspace/tmp/mitm-live-20260315-unfollow/live_unfollow.mitm')
interesting=[]
with capture.open('rb') as fp:
    for flow in FlowReader(fp).stream():
        if not isinstance(flow, http.HTTPFlow):
            continue
        req=flow.request
        host=req.host or ''
        path=req.path or ''
        if 'xiaohongshu.com' not in host and 'xhscdn.com' not in host:
            continue
        if any(k in path.lower() for k in ['unfollow','followings','follow','relation']):
            rec={
                'method': req.method,
                'host': host,
                'url': req.pretty_url,
                'path': path,
                'headers': dict(req.headers.items(multi=False)),
                'query': parse_qs(urlparse(req.pretty_url).query),
                'body_text': req.get_text(strict=False) if req.raw_content else '',
                'status': flow.response.status_code if flow.response else None,
                'resp_text': flow.response.get_text(strict=False)[:4000] if flow.response else ''
            }
            interesting.append(rec)
print('count', len(interesting))
for r in interesting:
    print('\n===', r['method'], r['host'], r['path'])
    print('status', r['status'])
    print('body', r['body_text'][:800])
    print('resp', r['resp_text'][:800])
Path('/Users/dxm/.openclaw/workspace/tmp/mitm-live-20260315-unfollow/unfollow_extract.json').write_text(json.dumps(interesting, ensure_ascii=False, indent=2))
