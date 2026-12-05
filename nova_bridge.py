#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
nova_bridge.py — мост между NOVA (браузер) и py.py внутри Alpine-VM.

Запускается самим init (строка ttyS0 в /etc/inittab), владеет serial-портом ttyS0.
Протокол (одна строка = одно сообщение, служебные строки начинаются с "@NOVA "):
  хост → гость:  "LOAD"      импортировать /opt/nova/py.py
                 "R <id>"    обработать запрос из /opt/nova/io/req-<id>.json
  гость → хост:  "@NOVA UP" | "@NOVA READY" | "@NOVA ERR <текст>" | "@NOVA D <id>"
Тела запросов/ответов идут файлами через общую 9p-папку, поэтому размер не ограничен
длиной строки tty. Сеть внутри VM не нужна: Flask-приложение вызывается напрямую
через app.test_client().
"""
import base64, importlib.util, json, os, sys, threading, traceback

IO = "/opt/nova/io"
PY = "/opt/nova/py.py"
os.makedirs(IO, exist_ok=True)
os.makedirs("/opt/nova/workspace", exist_ok=True)

try:
    import termios, tty
    tty.setraw(sys.stdin.fileno())      # без эха и без лимита 4096 в строке
except Exception:
    pass

_out = threading.Lock()
client = None
token = ""


def say(msg):
    with _out:
        sys.stdout.write("\n@NOVA " + msg + "\n")
        sys.stdout.flush()


def b64(b):
    return base64.b64encode(b).decode()


def load():
    global client, token
    try:
        spec = importlib.util.spec_from_file_location("py_server", PY)
        mod = importlib.util.module_from_spec(spec)
        sys.modules["py_server"] = mod
        spec.loader.exec_module(mod)           # __main__-блок py.py не выполняется
        client = mod.app.test_client()
        token = mod.CONFIG["token"]
        say("READY")
    except Exception as e:
        traceback.print_exc()
        say("ERR " + str(e).replace("\n", " ")[:300])


SKIP = {"host", "content-length", "connection", "x-py-token"}


def handle(rid):
    try:
        path = f"{IO}/req-{rid}.json"
        with open(path, "r", encoding="utf-8") as f:
            req = json.load(f)
        os.remove(path)
        headers = {k: v for k, v in (req.get("headers") or {}).items() if k.lower() not in SKIP}
        headers["X-Py-Token"] = token
        body = base64.b64decode(req.get("body_b64") or "")
        if client is None:
            raise RuntimeError("py.py ещё не загружен")
        r = client.open(req["path"], method=req.get("method", "GET"), headers=headers, data=body or None)
        out = {"status": r.status_code, "headers": dict(r.headers), "body_b64": b64(r.get_data())}
    except Exception as e:
        traceback.print_exc()
        out = {"status": 500, "headers": {"content-type": "application/json"},
               "body_b64": b64(json.dumps({"ok": False, "error": f"VM-мост: {e}"}).encode())}
    tmp, final = f"{IO}/res-{rid}.tmp", f"{IO}/res-{rid}.json"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(out, f)
    os.replace(tmp, final)
    say(f"D {rid}")


say("UP")
while True:
    line = sys.stdin.readline()
    if not line:
        break
    line = line.strip()
    if line == "LOAD":
        threading.Thread(target=load, daemon=True).start()
    elif line.startswith("R "):
        threading.Thread(target=handle, args=(line[2:].strip(),), daemon=True).start()
