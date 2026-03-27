"""
mitmproxy 脚本：捕获 Outlook 邮件拉取相关的 URL
用法: mitmdump -s outlook_capture.py
"""
import json
import datetime
from mitmproxy import http

# Outlook 相关域名
OUTLOOK_DOMAINS = [
    "outlook.office365.com",
    "outlook.office.com",
    "outlook.live.com",
    "substrate.office.com",
    "graph.microsoft.com",
    "mail.services.live.com",
    "owa.outlook.com",
]

# 邮件拉取相关的路径关键词
MAIL_FETCH_KEYWORDS = [
    "/api/v2.0/me/messages",
    "/api/v2.0/me/mailfolders",
    "/owa/service.svc",
    "/v1.0/me/messages",
    "/v1.0/me/mailFolders",
    "/beta/me/messages",
    "/beta/me/mailFolders",
    "GetConversationItems",
    "FindConversation",
    "FindItem",
    "SyncFolderItems",
    "SyncFolderHierarchy",
    "GetFolder",
    "GetItem",
    "/mail/",
    "/inbox",
    "MailboxSync",
    "outlookgateway",
]

captured = []


def request(flow: http.HTTPFlow):
    host = flow.request.pretty_host
    path = flow.request.path
    url = flow.request.pretty_url

    # 检查是否为 Outlook 相关域名
    is_outlook = any(d in host for d in OUTLOOK_DOMAINS)
    if not is_outlook:
        return

    # 检查是否为邮件拉取相关路径
    is_mail_fetch = any(kw.lower() in path.lower() for kw in MAIL_FETCH_KEYWORDS)

    ts = datetime.datetime.now().strftime("%H:%M:%S")
    method = flow.request.method

    if is_mail_fetch:
        print(f"\n{'='*80}")
        print(f"[{ts}] *** 邮件拉取 *** {method} {url}")
        print(f"  Host: {host}")
        print(f"  Path: {path}")
        if flow.request.query:
            print(f"  Query: {dict(flow.request.query)}")
        print(f"{'='*80}")
        captured.append({
            "time": ts,
            "type": "MAIL_FETCH",
            "method": method,
            "url": url,
            "host": host,
            "path": path,
        })
    else:
        # 其他 Outlook 请求也打印（较简略）
        print(f"[{ts}] [outlook] {method} {path[:120]}")


def done():
    if captured:
        out = "outlook_mail_urls.json"
        with open(out, "w") as f:
            json.dump(captured, f, indent=2, ensure_ascii=False)
        print(f"\n已保存 {len(captured)} 条邮件拉取 URL 到 {out}")
