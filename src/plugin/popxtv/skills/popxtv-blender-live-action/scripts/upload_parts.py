# 照 upload_ticket 回的那张票，把一个本地文件一片一片 POST 上去，打印最后一片回来的 path。
# 只用 Python 标准库，不需要装别的；没有 python3 时也能用 Blender 自带的 Python 跑：
#   python3 scripts/upload_parts.py --ticket previs/ticket.json --file previs/previs_v1.mp4
#   blender -b --factory-startup -P scripts/upload_parts.py -- --ticket previs/ticket.json --file previs/previs_v1.mp4
# ticket.json 就是 upload_ticket 的回包原样存下来（至少要有 parts、headers、method）。
# 片必须按顺序发、不能并发；某片回 409 时按回包里的 expect 从那一片接着发。
# 最后一行打 POPXTV_UPLOAD {"path": ..., "upload_id": ...}，拿 path 和 upload_id 去调 upload_complete。

import json
import sys
import time
import urllib.error
import urllib.request


def args():
    a = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]

    def opt(name):
        if name not in a or a.index(name) + 1 >= len(a):
            raise SystemExit("缺 " + name)
        return a[a.index(name) + 1]

    return opt("--ticket"), opt("--file")


def post(url, method, headers, body):
    req = urllib.request.Request(url, data=body, method=method)
    for k, v in headers.items():
        try:
            str(v).encode("latin-1")
        except UnicodeEncodeError:
            raise SystemExit("请求头 %s 里有非 ASCII 字符（多半是文件名）。把文件改成英文名，重新申请上传票" % k)
        req.add_header(k, str(v))
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            return r.status, json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read() or b"{}")
        except ValueError:
            return e.code, {}


def main():
    ticket_path, file_path = args()
    with open(ticket_path, encoding="utf-8") as f:
        t = json.load(f)
    parts = sorted(t["parts"], key=lambda p: p["index"])
    method = t.get("method", "POST")
    headers = t.get("headers", {})
    i, tries, last = 0, 0, None
    with open(file_path, "rb") as fh:
        while i < len(parts):
            p = parts[i]
            fh.seek(p["offset"])
            body = fh.read(p["length"])
            if len(body) != p["length"]:
                raise SystemExit("文件比上传票上登记的短：第 %d 片只读到 %d 字节。文件变过就重新申请上传票" % (i, len(body)))
            status, reply = post(p["url"], method, headers, body)
            if status == 409 and isinstance(reply.get("expect"), int):
                print("第 %d 片回 409，服务端要从第 %d 片接着发" % (i, reply["expect"]), file=sys.stderr)
                i = reply["expect"]
                continue
            if status >= 500 or status == 429:
                tries += 1
                if tries > 5:
                    raise SystemExit("第 %d 片连续失败（%d）：%s" % (i, status, reply))
                time.sleep(2 * tries)
                continue  # 同一片原样重发，服务端认得出重复的片
            if status >= 400:
                raise SystemExit("第 %d 片被拒（%d）：%s" % (i, status, reply.get("error", reply)))
            tries, last = 0, reply
            print("第 %d/%d 片已传" % (i + 1, len(parts)), file=sys.stderr)
            i += 1
    path = (last or {}).get("path")
    if not path:
        raise SystemExit("最后一片的回包里没有 path：%s" % last)
    print("POPXTV_UPLOAD " + json.dumps({"path": path, "upload_id": t.get("upload_id")}, ensure_ascii=False))


main()
