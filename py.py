#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
py.py — локальный сервер-компаньон для NOVA UNIVERSE (index.html).

Он даёт веб-странице то, что браузер сам сделать не может: реальное
скачивание/субтитры YouTube (yt-dlp), GPT4Free как провайдер чата без
ключа, доступ к файлам в песочнице workspace/, скриншот+OCR, выполнение
кода, git, PDF/Excel, SQLite, отправку почты, камеру, графики, инфо о
системе, печать, проверку сайтов, headless-браузер, локальные .gguf
модели, Whisper и (по явному включению) управление компьютером.

Работает ТОЛЬКО на 127.0.0.1 и защищён секретным токеном (печатается при запуске). Ничего никуда не
отправляет само по себе: только когда конкретный запрос приходит со
страницы (а страница — только когда об этом попросил пользователь или
ИИ по ходу разговора и с явно включённым в Настройках инструментом).

Установка и запуск:
    pip install -r requirements.txt
    python py.py
Обязательные зависимости: flask, flask-cors, requests.
Всё остальное — опционально: без нужного пакета конкретная функция
вернёт понятную ошибку с командой pip install, остальной сервер при
этом продолжит работать как обычно.

Настройки, которые страница сама не может знать (например, пароль от
почты) — в файле py_config.json рядом с этим скриптом; он создаётся
автоматически при первом запуске с пустыми значениями.
"""

import atexit
import base64
import collections
import io
import json
import os
import re
import secrets
import shutil
import socket
import sqlite3
import subprocess
import sys
import time
import threading
import traceback
import urllib.parse
import webbrowser
import zipfile
from email.mime.text import MIMEText
from email.utils import formataddr

try:
    from flask import Flask, request, jsonify, Response, send_from_directory, abort
    from flask_cors import CORS
except ImportError:
    print("ОШИБКА: не установлены обязательные зависимости.")
    print("Выполните:  pip install flask flask-cors requests")
    sys.exit(1)

try:
    import requests
except ImportError:
    print("ОШИБКА: не установлен пакет requests.  pip install requests")
    sys.exit(1)


# ───────────────────────────── базовые пути ──────────────────────────────

HERE = os.path.dirname(os.path.abspath(__file__))
WORKSPACE = os.path.join(HERE, "workspace")
LOCALMODELS_DIR = os.path.join(HERE, "localmodels")
DOWNLOADS_DIR = os.path.join(HERE, "downloads")
CONFIG_PATH = os.path.join(HERE, "py_config.json")

for d in (WORKSPACE, LOCALMODELS_DIR, DOWNLOADS_DIR):
    os.makedirs(d, exist_ok=True)

DEFAULT_CONFIG = {
    "port": 8756,
    "token": "",
    "smtp_host": "",
    "smtp_port": 587,
    "smtp_user": "",
    "smtp_password": "",
    "smtp_use_tls": True,
    "computer_control_enabled": False,
}


def load_config():
    if os.path.exists(CONFIG_PATH):
        try:
            with open(CONFIG_PATH, "r", encoding="utf-8") as f:
                cfg = json.load(f)
            merged = dict(DEFAULT_CONFIG)
            merged.update(cfg)
            return merged
        except Exception:
            pass
    with open(CONFIG_PATH, "w", encoding="utf-8") as f:
        json.dump(DEFAULT_CONFIG, f, indent=2, ensure_ascii=False)
    return dict(DEFAULT_CONFIG)


CONFIG = load_config()
if not CONFIG.get("token"):
    # Секретный токен: без него py.py никого не пускает. Иначе любой сайт, открытый
    # в браузере, мог бы дёргать localhost:8756 (выполнять код, читать файлы…).
    CONFIG["token"] = secrets.token_urlsafe(24)
    try:
        with open(CONFIG_PATH, "w", encoding="utf-8") as f:
            json.dump(CONFIG, f, indent=2, ensure_ascii=False)
    except Exception:
        pass
PORT = int(os.environ.get("PY_SERVER_PORT", CONFIG.get("port", 8756)))


def safe_workspace_path(rel_path, base_dir=WORKSPACE):
    """Резолвит путь относительно base_dir и не даёт выйти за его пределы."""
    rel_path = (rel_path or "").strip().lstrip("/\\")
    target = os.path.abspath(os.path.join(base_dir, rel_path))
    base = os.path.abspath(base_dir)
    if target != base and not target.startswith(base + os.sep):
        raise ValueError("Путь выходит за пределы разрешённой папки.")
    return target


def err(message, status=400):
    return jsonify({"ok": False, "error": str(message)}), status


def missing_dep(pkg_name, pip_name=None):
    pip_name = pip_name or pkg_name
    return err(
        f"На сервере py.py не установлен пакет «{pkg_name}» — выполните: pip install {pip_name}",
        status=501,
    )


# ───────────────────────────── опциональные зависимости ──────────────────

def _try_import(name):
    try:
        return __import__(name)
    except ImportError:
        return None


yt_dlp = _try_import("yt_dlp")
g4f = _try_import("g4f")
PIL = _try_import("PIL")
if PIL:
    from PIL import Image, ImageDraw, ImageFont
pytesseract = _try_import("pytesseract")
mss_module = _try_import("mss")
cv2 = _try_import("cv2")
psutil = _try_import("psutil")
pypdf = _try_import("pypdf") or _try_import("PyPDF2")
openpyxl = _try_import("openpyxl")
matplotlib = _try_import("matplotlib")
if matplotlib:
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
pyautogui = _try_import("pyautogui")
sync_playwright = None
_pw = _try_import("playwright")
if _pw:
    try:
        from playwright.sync_api import sync_playwright as _spw
        sync_playwright = _spw
    except Exception:
        sync_playwright = None
llama_cpp = _try_import("llama_cpp")
whisper_module = _try_import("whisper")
rarfile = _try_import("rarfile")


app = Flask(__name__)
CORS(app, resources={r"/*": {"origins": "*"}})


# ───────────────────────────── / (проверка соединения) ───────────────────

def _supplied_token():
    return request.headers.get("X-Py-Token") or request.args.get("t") or ""


@app.before_request
def _auth_guard():
    if request.method == "OPTIONS" or request.path == "/":
        return None
    if not secrets.compare_digest(_supplied_token(), CONFIG["token"]):
        return jsonify({
            "ok": False, "auth_required": True,
            "error": "Нужен токен py.py: скопируйте его из консоли (или py_config.json) в Настройки → py.py",
        }), 401
    return None


@app.route("/", methods=["GET"])
def index():
    return jsonify({
        "ok": True,
        "name": "py.py",
        "auth_required": True,
        "auth_ok": secrets.compare_digest(_supplied_token(), CONFIG["token"]),
        "g4f_available": g4f is not None,
        "capabilities": {
            "mcp_stdio": True,
            "terminal": True,
            "pty": os.name != "nt",
            "vm_service": True,
            "system_fs": bool(CONFIG.get("system_fs_enabled", False)),
            "termux": bool(CONFIG.get("termux_enabled", False)) and bool(_shutil.which("termux-battery-status")),
            "agent_computer": True,
            "youtube": yt_dlp is not None,
            "gpt4free": g4f is not None,
            "screenshot": mss_module is not None,
            "ocr": pytesseract is not None,
            "camera": cv2 is not None,
            "system_info": psutil is not None,
            "pdf": pypdf is not None,
            "spreadsheet": openpyxl is not None,
            "chart": matplotlib is not None,
            "image_edit": PIL is not None,
            "browser_automate": sync_playwright is not None,
            "local_gguf": llama_cpp is not None,
            "whisper": whisper_module is not None,
            "computer_control": pyautogui is not None and CONFIG.get("computer_control_enabled", False),
        },
    })


# ───────────────────────────── GPT4Free (/v1/...) ─────────────────────────

@app.route("/v1/models", methods=["GET"])
def v1_models():
    if g4f is None:
        return missing_dep("g4f")
    # У g4f нет единого стабильного публичного списка моделей на все версии,
    # поэтому отдаём практичный курируемый список часто поддерживаемых имён.
    curated = [
        "gpt-4o", "gpt-4o-mini", "gpt-4", "gpt-3.5-turbo",
        "llama-3.1-70b", "llama-3.1-8b", "mixtral-8x7b",
        "claude-3.5-sonnet", "gemini-pro", "gemini-1.5-flash",
    ]
    return jsonify({"object": "list", "data": [{"id": m, "object": "model"} for m in curated]})


@app.route("/v1/chat/completions", methods=["POST"])
def v1_chat_completions():
    if g4f is None:
        return missing_dep("g4f")
    payload = request.get_json(force=True, silent=True) or {}
    model = payload.get("model") or "gpt-4o-mini"
    messages = payload.get("messages") or []
    stream = bool(payload.get("stream", False))

    if not stream:
        try:
            text = g4f.ChatCompletion.create(model=model, messages=messages, stream=False)
            if not isinstance(text, str):
                text = str(text)
        except Exception as e:
            return err(f"g4f: {e}", status=502)
        return jsonify({
            "id": f"g4f-{int(time.time())}",
            "object": "chat.completion",
            "model": model,
            "choices": [{"index": 0, "message": {"role": "assistant", "content": text}, "finish_reason": "stop"}],
        })

    def gen():
        try:
            response = g4f.ChatCompletion.create(model=model, messages=messages, stream=True)
            for chunk in response:
                text = chunk if isinstance(chunk, str) else str(chunk)
                data = {"id": f"g4f-{int(time.time())}", "object": "chat.completion.chunk", "model": model,
                        "choices": [{"index": 0, "delta": {"content": text}, "finish_reason": None}]}
                yield f"data: {json.dumps(data)}\n\n"
            yield "data: [DONE]\n\n"
        except Exception as e:
            yield f"data: {json.dumps({'error': str(e)})}\n\n"
            yield "data: [DONE]\n\n"

    return Response(gen(), mimetype="text/event-stream")


# ───────────────────────────── общий CORS-прокси ──────────────────────────

@app.route("/api/proxy", methods=["POST"])
def api_proxy():
    payload = request.get_json(force=True, silent=True) or {}
    url = payload.get("url")
    method = (payload.get("method") or "GET").upper()
    headers = payload.get("headers") or {}
    body = payload.get("body")
    if not url:
        return err("Не указан url")
    try:
        kwargs = {"headers": headers, "timeout": 60}
        if body is not None:
            kwargs["json"] = body
        res = requests.request(method, url, **kwargs)
        try:
            data = res.json()
        except Exception:
            data = res.text
        return jsonify({"ok": res.ok, "status_code": res.status_code, "data": data})
    except Exception as e:
        return jsonify({"ok": False, "status_code": 0, "error": str(e)}), 502


# ───────────────────────────── «Компьютеры» агентов группового чата ───────

AGENTS_ROOT = os.path.join(WORKSPACE, "agents")
_PC_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
PC_MAX_FILE = 200_000
PC_TIMEOUT = int(os.environ.get("PY_PC_TIMEOUT", "60"))


def _pc_base(group, scope):
    """workspace/agents/<группа>/<агент или shared>; id строго [A-Za-z0-9_-]."""
    if not _PC_ID.match(str(group or "")) or not _PC_ID.match(str(scope or "")):
        raise ValueError("Некорректный id группы или агента")
    base = os.path.join(AGENTS_ROOT, group, scope)
    os.makedirs(base, exist_ok=True)
    return base


def _pc_path(group, scope, rel):
    base = _pc_base(group, scope)
    target = safe_workspace_path(rel or "", base_dir=base)
    # защита от симлинков, ведущих наружу
    real_base, real_target = os.path.realpath(base), os.path.realpath(target)
    if real_target != real_base and not real_target.startswith(real_base + os.sep):
        raise ValueError("Путь выходит за пределы папки агента.")
    return base, target


@app.route("/api/pc/ls", methods=["POST"])
def pc_ls():
    p = request.get_json(force=True, silent=True) or {}
    try:
        base, target = _pc_path(p.get("group"), p.get("scope"), p.get("path"))
    except ValueError as e:
        return err(e)
    prefix = os.path.relpath(target, base).replace(os.sep, "/")
    entries = []
    for root, dirs, files in os.walk(base):
        dirs[:] = [d for d in dirs if not os.path.islink(os.path.join(root, d))]
        for fn in files:
            full = os.path.join(root, fn)
            if os.path.islink(full):
                continue
            rel = os.path.relpath(full, base).replace(os.sep, "/")
            if prefix not in (".", "") and rel != prefix and not rel.startswith(prefix + "/"):
                continue
            entries.append({"path": rel, "size_bytes": os.path.getsize(full)})
            if len(entries) >= 500:
                break
    return jsonify({"ok": True, "entries": sorted(entries, key=lambda x: x["path"])})


@app.route("/api/pc/read", methods=["POST"])
def pc_read():
    p = request.get_json(force=True, silent=True) or {}
    try:
        _, target = _pc_path(p.get("group"), p.get("scope"), p.get("path"))
    except ValueError as e:
        return err(e)
    if not os.path.isfile(target):
        return err(f"файл не найден: {p.get('path')}", status=404)
    with open(target, "r", encoding="utf-8", errors="replace") as f:
        return jsonify({"ok": True, "content": f.read(PC_MAX_FILE)})


@app.route("/api/pc/write", methods=["POST"])
def pc_write():
    p = request.get_json(force=True, silent=True) or {}
    content = str(p.get("content", ""))
    if len(content) > PC_MAX_FILE:
        return err(f"файл слишком большой (максимум {PC_MAX_FILE} символов)")
    try:
        base, target = _pc_path(p.get("group"), p.get("scope"), p.get("path"))
    except ValueError as e:
        return err(e)
    if target == base or os.path.isdir(target):
        return err("не указан файл")
    os.makedirs(os.path.dirname(target), exist_ok=True)
    with open(target, "w", encoding="utf-8") as f:
        f.write(content)
    return jsonify({"ok": True, "size_bytes": os.path.getsize(target)})


@app.route("/api/pc/rm", methods=["POST"])
def pc_rm():
    p = request.get_json(force=True, silent=True) or {}
    try:
        base, target = _pc_path(p.get("group"), p.get("scope"), p.get("path"))
    except ValueError as e:
        return err(e)
    if target == base:
        return err("нельзя удалить корень папки агента")
    if os.path.isdir(target):
        shutil.rmtree(target)
    elif os.path.exists(target):
        os.remove(target)
    else:
        return err(f"файл не найден: {p.get('path')}", status=404)
    return jsonify({"ok": True})


@app.route("/api/pc/run_python", methods=["POST"])
def pc_run_python():
    """Python на ПК пользователя: cwd — папка агента, общая папка команды — ../shared.
    Это НЕ песочница: код исполняется с правами py.py, поэтому в NOVA это действие
    по умолчанию требует подтверждения пользователя."""
    p = request.get_json(force=True, silent=True) or {}
    try:
        base = _pc_base(p.get("group"), p.get("scope"))
        shared = _pc_base(p.get("group"), "shared")
    except ValueError as e:
        return err(e)
    env = dict(os.environ)
    env["NOVA_SHARED"] = shared
    try:
        proc = subprocess.run([sys.executable, "-c", str(p.get("code", ""))], cwd=base, env=env,
                              capture_output=True, text=True, timeout=PC_TIMEOUT)
        return jsonify({"ok": True, "stdout": proc.stdout[:20000], "error": (proc.stderr[:20000] if proc.returncode != 0 else "") or None})
    except subprocess.TimeoutExpired:
        return jsonify({"ok": True, "stdout": "", "error": f"Превышено время выполнения ({PC_TIMEOUT} сек)."})
    except Exception as e:
        return jsonify({"ok": True, "stdout": "", "error": str(e)})


# ───────────────────────────── MCP (Model Context Protocol) ───────────────

@app.route("/api/mcp/http", methods=["POST"])
def mcp_http():
    """Прокси для удалённых MCP-серверов (Streamable HTTP): снимает CORS-ограничения браузера."""
    payload = request.get_json(force=True, silent=True) or {}
    url, headers, body = payload.get("url"), payload.get("headers") or {}, payload.get("body")
    if not url or not re.match(r"^https?://", url):
        return err("Нужен http(s) URL MCP-сервера")
    try:
        r = requests.post(url, json=body, headers=headers, timeout=90)
    except Exception as e:
        return err(f"Не удалось связаться с MCP-сервером: {e}", status=502)
    session = r.headers.get("Mcp-Session-Id")
    if r.status_code in (202, 204):
        return jsonify({"ok": True, "messages": [], "session": session})
    if not r.ok:
        return err(f"MCP-сервер ответил HTTP {r.status_code}: {r.text[:300]}", status=502)
    messages = []
    if "text/event-stream" in r.headers.get("content-type", ""):
        for block in re.split(r"\r?\n\r?\n", r.text):
            data = "\n".join(l[5:].lstrip(" ") for l in block.splitlines() if l.startswith("data:"))
            if data:
                try:
                    messages.append(json.loads(data))
                except Exception:
                    pass
    else:
        try:
            j = r.json()
            messages = j if isinstance(j, list) else [j]
        except Exception:
            return err("MCP-сервер вернул не JSON", status=502)
    return jsonify({"ok": True, "messages": messages, "session": session})


class StdioMcp:
    """Локальный MCP-сервер: процесс, говорящий JSON-RPC построчно через stdin/stdout."""

    def __init__(self, command, args, env):
        exe = shutil.which(command) or command  # на Windows npx -> npx.cmd
        full_env = dict(os.environ)
        full_env.update({str(k): str(v) for k, v in (env or {}).items()})
        self.proc = subprocess.Popen(
            [exe] + [str(a) for a in args],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            cwd=WORKSPACE, env=full_env, text=True, encoding="utf-8", errors="replace", bufsize=1,
        )
        self.write_lock = threading.Lock()
        self.cond = threading.Condition()
        self.responses = {}
        self.stderr_tail = collections.deque(maxlen=20)
        threading.Thread(target=self._read_out, daemon=True).start()
        threading.Thread(target=self._read_err, daemon=True).start()

    def alive(self):
        return self.proc.poll() is None

    def _read_out(self):
        for line in self.proc.stdout:
            try:
                msg = json.loads(line)
            except Exception:
                continue
            if isinstance(msg, dict) and "id" in msg and ("result" in msg or "error" in msg):
                with self.cond:
                    self.responses[msg["id"]] = msg
                    self.cond.notify_all()
        with self.cond:
            self.cond.notify_all()

    def _read_err(self):
        for line in self.proc.stderr:
            self.stderr_tail.append(line.rstrip())

    def send(self, msg):
        with self.write_lock:
            self.proc.stdin.write(json.dumps(msg, ensure_ascii=False) + "\n")
            self.proc.stdin.flush()

    def call(self, msg, timeout=90):
        self.send(msg)
        deadline = time.time() + timeout
        with self.cond:
            while msg["id"] not in self.responses:
                left = deadline - time.time()
                if left <= 0 or not self.alive():
                    break
                self.cond.wait(timeout=min(left, 1.0))
            return self.responses.pop(msg["id"], None)

    def stop(self):
        try:
            self.proc.terminate()
            self.proc.wait(timeout=3)
        except Exception:
            try:
                self.proc.kill()
            except Exception:
                pass


_mcp_procs = {}
_mcp_lock = threading.Lock()


@atexit.register
def _stop_all_mcp():
    for p in list(_mcp_procs.values()):
        p.stop()


@app.route("/api/mcp/stdio/start", methods=["POST"])
def mcp_stdio_start():
    payload = request.get_json(force=True, silent=True) or {}
    sid, command = str(payload.get("id") or ""), str(payload.get("command") or "").strip()
    args = payload.get("args") or []
    if not sid or not command or not isinstance(args, list):
        return err("Нужны id, command и args")
    with _mcp_lock:
        existing = _mcp_procs.get(sid)
        if existing and existing.alive():
            return jsonify({"ok": True, "reused": True})
        if len([p for p in _mcp_procs.values() if p.alive()]) >= 8:
            return err("Слишком много запущенных MCP-процессов (максимум 8)")
        try:
            _mcp_procs[sid] = StdioMcp(command, args, payload.get("env") or {})
        except FileNotFoundError:
            return err(f"Команда «{command}» не найдена. Установите её (для npx нужен Node.js, для uvx — uv).")
        except Exception as e:
            return err(f"Не удалось запустить: {e}", status=500)
    return jsonify({"ok": True})


@app.route("/api/mcp/stdio/rpc", methods=["POST"])
def mcp_stdio_rpc():
    payload = request.get_json(force=True, silent=True) or {}
    p = _mcp_procs.get(str(payload.get("id") or ""))
    if not p or not p.alive():
        tail = "\n".join(p.stderr_tail) if p else ""
        return jsonify({"ok": False, "not_running": True, "error": "MCP-процесс не запущен или завершился. " + tail[-400:]}), 409
    message = payload.get("message")
    if not isinstance(message, dict):
        return err("Нужен message")
    try:
        if payload.get("wait", True) and "id" in message:
            resp = p.call(message)
            if resp is None:
                tail = "\n".join(p.stderr_tail)
                return err("MCP-сервер не ответил вовремя. " + tail[-400:], status=504)
            return jsonify({"ok": True, "messages": [resp]})
        p.send(message)
        return jsonify({"ok": True, "messages": []})
    except Exception as e:
        return err(f"Ошибка обмена с MCP-процессом: {e}", status=500)


@app.route("/api/mcp/stdio/stop", methods=["POST"])
def mcp_stdio_stop():
    payload = request.get_json(force=True, silent=True) or {}
    p = _mcp_procs.pop(str(payload.get("id") or ""), None)
    if p:
        p.stop()
    return jsonify({"ok": True})


# ───────────────────────────── YouTube (yt-dlp) ───────────────────────────

def _yt_langs_from_info(info):
    langs = set()
    for d in (info.get("subtitles") or {}, info.get("automatic_captions") or {}):
        langs.update(d.keys())
    return sorted(langs)


@app.route("/api/youtube/info", methods=["GET"])
def yt_info():
    if yt_dlp is None:
        return missing_dep("yt-dlp")
    url = request.args.get("url", "")
    if not url:
        return err("Не указан url")
    try:
        with yt_dlp.YoutubeDL({"quiet": True, "skip_download": True, "noplaylist": True}) as ydl:
            info = ydl.extract_info(url, download=False)
        return jsonify({
            "ok": True,
            "title": info.get("title"),
            "channel": info.get("channel") or info.get("uploader"),
            "duration_seconds": info.get("duration"),
            "view_count": info.get("view_count"),
            "upload_date": info.get("upload_date"),
            "description": (info.get("description") or "")[:2000],
            "thumbnail": info.get("thumbnail"),
            "subtitle_languages": _yt_langs_from_info(info),
        })
    except Exception as e:
        return err(f"Не удалось получить информацию о видео: {e}", status=502)


@app.route("/api/youtube/search", methods=["GET"])
def yt_search():
    if yt_dlp is None:
        return missing_dep("yt-dlp")
    q = request.args.get("q", "")
    limit = min(int(request.args.get("limit", 10) or 10), 25)
    if not q:
        return err("Не указан запрос q")
    try:
        with yt_dlp.YoutubeDL({"quiet": True, "skip_download": True, "extract_flat": "in_playlist"}) as ydl:
            info = ydl.extract_info(f"ytsearch{limit}:{q}", download=False)
        results = []
        for e in (info.get("entries") or []):
            vid = e.get("id")
            results.append({
                "title": e.get("title"),
                "channel": e.get("channel") or e.get("uploader"),
                "duration_seconds": e.get("duration"),
                "view_count": e.get("view_count"),
                "url": f"https://www.youtube.com/watch?v={vid}" if vid else e.get("url"),
                "thumbnail": e.get("thumbnail") or (e.get("thumbnails") or [{}])[-1].get("url"),
            })
        return jsonify({"ok": True, "results": results})
    except Exception as e:
        return err(f"Ошибка поиска: {e}", status=502)


def _vtt_to_text(vtt_data):
    lines = []
    for line in vtt_data.splitlines():
        line = line.strip()
        if not line or line.upper().startswith("WEBVTT") or "-->" in line:
            continue
        if re.match(r"^\d+$", line):
            continue
        line = re.sub(r"<[^>]+>", "", line)
        if line:
            lines.append(line)
    seen = []
    for l in lines:
        if not seen or seen[-1] != l:
            seen.append(l)
    return "\n".join(seen)


@app.route("/api/youtube/transcript", methods=["GET"])
def yt_transcript():
    if yt_dlp is None:
        return missing_dep("yt-dlp")
    url = request.args.get("url", "")
    lang = request.args.get("lang", "ru") or "ru"
    if not url:
        return err("Не указан url")
    try:
        with yt_dlp.YoutubeDL({"quiet": True, "skip_download": True, "writesubtitles": True,
                                "writeautomaticsub": True, "subtitlesformat": "vtt"}) as ydl:
            info = ydl.extract_info(url, download=False)
        manual = info.get("subtitles") or {}
        auto = info.get("automatic_captions") or {}
        source = None
        track = None
        for pool, label in ((manual, "manual"), (auto, "auto")):
            for candidate_lang in (lang, "en"):
                if candidate_lang in pool:
                    track, source = pool[candidate_lang], label
                    break
            if track:
                break
        if not track:
            for pool, label in ((manual, "manual"), (auto, "auto")):
                if pool:
                    first_lang = next(iter(pool))
                    track, source = pool[first_lang], label
                    break
        if not track:
            return jsonify({"ok": True, "text": "", "source": None})
        vtt_url = None
        for fmt in track:
            if fmt.get("ext") == "vtt":
                vtt_url = fmt.get("url")
                break
        if not vtt_url and track:
            vtt_url = track[0].get("url")
        if not vtt_url:
            return jsonify({"ok": True, "text": "", "source": source})
        vtt_res = requests.get(vtt_url, timeout=20)
        text = _vtt_to_text(vtt_res.text)
        return jsonify({"ok": True, "text": text, "source": source})
    except Exception as e:
        return err(f"Не удалось получить субтитры: {e}", status=502)


@app.route("/api/youtube/download", methods=["POST"])
def yt_download():
    if yt_dlp is None:
        return missing_dep("yt-dlp")
    payload = request.get_json(force=True, silent=True) or {}
    url = payload.get("url")
    mode = payload.get("mode", "video")
    quality = payload.get("quality", "best")
    if not url:
        return err("Не указан url")
    ts = int(time.time())
    outtmpl = os.path.join(DOWNLOADS_DIR, f"%(title).80s-{ts}.%(ext)s")
    ydl_opts = {"quiet": True, "noplaylist": True, "outtmpl": outtmpl}
    if mode == "audio":
        ydl_opts.update({
            "format": "bestaudio/best",
            "postprocessors": [{"key": "FFmpegExtractAudio", "preferredcodec": "mp3", "preferredquality": "192"}],
        })
    else:
        if quality and quality != "best":
            ydl_opts["format"] = f"bestvideo[height<={quality}]+bestaudio/best[height<={quality}]"
        else:
            ydl_opts["format"] = "bestvideo+bestaudio/best"
        ydl_opts["merge_output_format"] = "mp4"
    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(url, download=True)
            filename = ydl.prepare_filename(info)
            if mode == "audio":
                filename = os.path.splitext(filename)[0] + ".mp3"
            elif not filename.endswith(".mp4") and os.path.exists(os.path.splitext(filename)[0] + ".mp4"):
                filename = os.path.splitext(filename)[0] + ".mp4"
        if not os.path.exists(filename):
            return err("Файл не был создан — возможно, нужен ffmpeg в PATH.", status=502)
        size_bytes = os.path.getsize(filename)
        basename = os.path.basename(filename)
        return jsonify({
            "ok": True,
            "title": info.get("title"),
            "filename": basename,
            "size_bytes": size_bytes,
            "download_url": f"http://127.0.0.1:{PORT}/downloads/{requests.utils.quote(basename)}?t={urllib.parse.quote(CONFIG['token'])}",
        })
    except Exception as e:
        return err(f"Не удалось скачать: {e}. Убедитесь, что установлен ffmpeg.", status=502)


@app.route("/downloads/<path:filename>", methods=["GET"])
def serve_download(filename):
    return send_from_directory(DOWNLOADS_DIR, filename, as_attachment=True)


# ───────────────────────────── файловая песочница ─────────────────────────

@app.route("/api/fs/list", methods=["GET"])
def fs_list():
    try:
        target = safe_workspace_path(request.args.get("path", ""))
    except ValueError as e:
        return err(e)
    if not os.path.exists(target):
        return jsonify({"ok": True, "entries": []})
    entries = []
    for name in sorted(os.listdir(target)):
        full = os.path.join(target, name)
        entries.append({
            "name": name,
            "is_dir": os.path.isdir(full),
            "size_bytes": None if os.path.isdir(full) else os.path.getsize(full),
        })
    return jsonify({"ok": True, "entries": entries})


@app.route("/api/fs/read", methods=["GET"])
def fs_read():
    try:
        target = safe_workspace_path(request.args.get("path", ""))
    except ValueError as e:
        return err(e)
    if not os.path.isfile(target):
        return err("Файл не найден", status=404)
    try:
        with open(target, "r", encoding="utf-8", errors="replace") as f:
            content = f.read()
        return jsonify({"ok": True, "content": content})
    except Exception as e:
        return err(str(e), status=500)


@app.route("/api/fs/write", methods=["POST"])
def fs_write():
    payload = request.get_json(force=True, silent=True) or {}
    try:
        target = safe_workspace_path(payload.get("path", ""))
    except ValueError as e:
        return err(e)
    os.makedirs(os.path.dirname(target), exist_ok=True)
    content = payload.get("content", "")
    with open(target, "w", encoding="utf-8") as f:
        f.write(content)
    return jsonify({"ok": True, "size_bytes": os.path.getsize(target)})


@app.route("/api/fs/delete", methods=["POST"])
def fs_delete():
    payload = request.get_json(force=True, silent=True) or {}
    try:
        target = safe_workspace_path(payload.get("path", ""))
    except ValueError as e:
        return err(e)
    if not os.path.exists(target):
        return err("Файл не найден", status=404)
    os.remove(target)
    return jsonify({"ok": True})


# ───────────────────────────── скриншот + OCR ─────────────────────────────

def _ocr_image(pil_image):
    if pytesseract is None:
        return None
    try:
        return pytesseract.image_to_string(pil_image, lang="rus+eng")
    except Exception:
        try:
            return pytesseract.image_to_string(pil_image)
        except Exception:
            return None


@app.route("/api/screenshot", methods=["GET"])
def api_screenshot():
    if mss_module is None or PIL is None:
        return missing_dep("mss/Pillow", "mss pillow")
    want_ocr = request.args.get("ocr", "false").lower() == "true"
    try:
        with mss_module.mss() as sct:
            shot = sct.grab(sct.monitors[0])
            img = Image.frombytes("RGB", shot.size, shot.rgb)
    except Exception as e:
        return err(f"Не удалось сделать скриншот: {e}", status=502)
    text = _ocr_image(img) if want_ocr else None
    return jsonify({"ok": True, "text": text})


@app.route("/api/ocr", methods=["POST"])
def api_ocr():
    if pytesseract is None or PIL is None:
        return missing_dep("pytesseract/Pillow (+ системный Tesseract-OCR)", "pytesseract pillow")
    payload = request.get_json(force=True, silent=True) or {}
    b64 = payload.get("image_base64", "")
    try:
        img = Image.open(io.BytesIO(base64.b64decode(b64)))
    except Exception as e:
        return err(f"Некорректное изображение: {e}")
    text = _ocr_image(img)
    return jsonify({"ok": True, "text": text or ""})


# ───────────────────────────── выполнение кода / git ──────────────────────

@app.route("/api/run_code", methods=["POST"])
def api_run_code():
    payload = request.get_json(force=True, silent=True) or {}
    code = payload.get("code", "")
    try:
        proc = subprocess.run(
            [sys.executable, "-c", code],
            cwd=WORKSPACE, capture_output=True, text=True, timeout=30,
        )
        stdout = proc.stdout
        error = proc.stderr if proc.returncode != 0 else (proc.stderr or None)
        return jsonify({"ok": True, "stdout": stdout, "error": error or None})
    except subprocess.TimeoutExpired:
        return jsonify({"ok": True, "stdout": "", "error": "Превышено время выполнения (30 сек)."})
    except Exception as e:
        return jsonify({"ok": True, "stdout": "", "error": str(e)})


GIT_ALLOWED = {"status", "diff", "log", "add", "commit", "branch", "show"}


@app.route("/api/git", methods=["POST"])
def api_git():
    payload = request.get_json(force=True, silent=True) or {}
    subcommand = payload.get("subcommand", "")
    extra_args = payload.get("args") or []
    if subcommand not in GIT_ALLOWED:
        return err(f"Подкоманда '{subcommand}' не разрешена. Разрешено: {', '.join(sorted(GIT_ALLOWED))}")
    try:
        proc = subprocess.run(
            ["git", subcommand] + [str(a) for a in extra_args],
            cwd=WORKSPACE, capture_output=True, text=True, timeout=30,
        )
        return jsonify({"ok": True, "stdout": proc.stdout, "stderr": proc.stderr})
    except FileNotFoundError:
        return err("git не установлен или не найден в PATH.")
    except Exception as e:
        return err(str(e), status=500)


# ───────────────────────────── PDF / SQLite / email ───────────────────────

@app.route("/api/pdf/extract_text", methods=["GET"])
def api_pdf_extract():
    if pypdf is None:
        return missing_dep("pypdf")
    try:
        target = safe_workspace_path(request.args.get("path", ""))
    except ValueError as e:
        return err(e)
    if not os.path.isfile(target):
        return err("Файл не найден", status=404)
    try:
        reader = pypdf.PdfReader(target)
        pages = [p.extract_text() or "" for p in reader.pages]
        return jsonify({"ok": True, "text": "\n\n".join(pages), "page_count": len(reader.pages)})
    except Exception as e:
        return err(f"Не удалось прочитать PDF: {e}", status=500)


@app.route("/api/db/query", methods=["POST"])
def api_db_query():
    payload = request.get_json(force=True, silent=True) or {}
    query = (payload.get("query") or "").strip()
    if not re.match(r"(?is)^select\b", query):
        return err("Разрешены только SELECT-запросы.")
    try:
        db_path = safe_workspace_path(payload.get("db_path", ""))
    except ValueError as e:
        return err(e)
    if not os.path.isfile(db_path):
        return err("Файл базы данных не найден", status=404)
    try:
        conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
        conn.row_factory = sqlite3.Row
        cur = conn.execute(query)
        rows = [dict(r) for r in cur.fetchmany(500)]
        truncated = cur.fetchone() is not None
        conn.close()
        return jsonify({"ok": True, "rows": rows, "row_count": len(rows), "truncated": truncated})
    except Exception as e:
        return err(f"Ошибка SQL: {e}", status=400)


@app.route("/api/send_email", methods=["POST"])
def api_send_email():
    payload = request.get_json(force=True, silent=True) or {}
    to, subject, body = payload.get("to"), payload.get("subject", ""), payload.get("body", "")
    if not to:
        return err("Не указан получатель")
    cfg = load_config()
    if not cfg.get("smtp_host") or not cfg.get("smtp_user"):
        return err(
            f"SMTP не настроен — заполните smtp_host/smtp_user/smtp_password в {CONFIG_PATH} и перезапустите py.py.",
            status=501,
        )
    try:
        import smtplib
        msg = MIMEText(body, "plain", "utf-8")
        msg["Subject"] = subject
        msg["From"] = formataddr(("NOVA UNIVERSE", cfg["smtp_user"]))
        msg["To"] = to
        with smtplib.SMTP(cfg["smtp_host"], int(cfg.get("smtp_port", 587)), timeout=20) as server:
            if cfg.get("smtp_use_tls", True):
                server.starttls()
            server.login(cfg["smtp_user"], cfg.get("smtp_password", ""))
            server.sendmail(cfg["smtp_user"], [to], msg.as_string())
        return jsonify({"ok": True, "to": to})
    except Exception as e:
        return err(f"Не удалось отправить письмо: {e}", status=502)


# ───────────────────────────── камера / изображения / графики ────────────

@app.route("/api/camera/photo", methods=["GET"])
def api_camera_photo():
    if cv2 is None:
        return missing_dep("opencv-python")
    cam = cv2.VideoCapture(0)
    try:
        ok, frame = cam.read()
        if not ok:
            return err("Не удалось получить кадр с камеры (нет доступа или камера не найдена).", status=502)
        ok2, buf = cv2.imencode(".png", frame)
        if not ok2:
            return err("Не удалось закодировать снимок.", status=500)
        b64 = base64.b64encode(buf.tobytes()).decode("ascii")
        return jsonify({"ok": True, "image_base64": b64})
    finally:
        cam.release()


@app.route("/api/image/manipulate", methods=["POST"])
def api_image_manipulate():
    if PIL is None:
        return missing_dep("Pillow", "pillow")
    payload = request.get_json(force=True, silent=True) or {}
    try:
        img = Image.open(io.BytesIO(base64.b64decode(payload.get("image_base64", ""))))
    except Exception as e:
        return err(f"Некорректное изображение: {e}")
    op = payload.get("operation")
    fmt = (payload.get("format") or img.format or "PNG").upper()
    try:
        if op == "resize":
            w, h = payload.get("width"), payload.get("height")
            if not w or not h:
                return err("Для resize нужны width и height")
            img = img.resize((int(w), int(h)))
        elif op == "crop":
            box = payload.get("box")
            if not box or len(box) != 4:
                return err("Для crop нужен box: [left, top, right, bottom]")
            img = img.crop(tuple(int(x) for x in box))
        elif op == "convert":
            if fmt in ("JPEG", "JPG") and img.mode in ("RGBA", "P"):
                img = img.convert("RGB")
        elif op == "add_text":
            img = img.convert("RGBA")
            draw = ImageDraw.Draw(img)
            pos = payload.get("position") or [10, 10]
            draw.text(tuple(pos), payload.get("text", ""), fill=(255, 0, 0, 255))
        else:
            return err(f"Неизвестная операция: {op}")
        buf = io.BytesIO()
        save_fmt = "JPEG" if fmt == "JPG" else fmt
        img.save(buf, format=save_fmt)
        return jsonify({"ok": True, "image_base64": base64.b64encode(buf.getvalue()).decode("ascii"), "format": save_fmt})
    except Exception as e:
        return err(f"Ошибка обработки изображения: {e}", status=500)


@app.route("/api/chart/render", methods=["POST"])
def api_chart_render():
    if matplotlib is None:
        return missing_dep("matplotlib")
    payload = request.get_json(force=True, silent=True) or {}
    chart_type = payload.get("type", "line")
    labels = payload.get("labels") or []
    series = payload.get("series") or []
    title = payload.get("title") or ""
    try:
        fig, ax = plt.subplots(figsize=(8, 5))
        if chart_type == "pie":
            values = (series[0].get("values") if series else []) or []
            ax.pie(values, labels=labels, autopct="%1.1f%%")
        else:
            x = range(len(labels)) if labels else None
            for s in series:
                name = s.get("name", "")
                values = s.get("values") or []
                if chart_type == "bar":
                    ax.bar([str(v) for v in labels] if labels else range(len(values)), values, label=name)
                elif chart_type == "scatter":
                    ax.scatter(range(len(values)), values, label=name)
                else:
                    ax.plot(labels if labels else range(len(values)), values, label=name, marker="o")
            if series and any(s.get("name") for s in series):
                ax.legend()
            ax.grid(True, alpha=0.3)
        if title:
            ax.set_title(title)
        buf = io.BytesIO()
        fig.tight_layout()
        fig.savefig(buf, format="png", dpi=130)
        plt.close(fig)
        return jsonify({"ok": True, "image_base64": base64.b64encode(buf.getvalue()).decode("ascii")})
    except Exception as e:
        return err(f"Ошибка построения графика: {e}", status=500)


# ───────────────────────────── таблицы (xlsx) ─────────────────────────────

@app.route("/api/spreadsheet/read", methods=["GET"])
def api_spreadsheet_read():
    if openpyxl is None:
        return missing_dep("openpyxl")
    try:
        target = safe_workspace_path(request.args.get("path", ""))
    except ValueError as e:
        return err(e)
    if not os.path.isfile(target):
        return err("Файл не найден", status=404)
    try:
        wb = openpyxl.load_workbook(target, data_only=True)
        sheet_name = request.args.get("sheet")
        ws = wb[sheet_name] if sheet_name and sheet_name in wb.sheetnames else wb.active
        rows = [[cell for cell in row] for row in ws.iter_rows(values_only=True)]
        return jsonify({"ok": True, "rows": rows, "sheet_names": wb.sheetnames})
    except Exception as e:
        return err(f"Не удалось прочитать таблицу: {e}", status=500)


@app.route("/api/spreadsheet/write", methods=["POST"])
def api_spreadsheet_write():
    if openpyxl is None:
        return missing_dep("openpyxl")
    payload = request.get_json(force=True, silent=True) or {}
    try:
        target = safe_workspace_path(payload.get("path", ""))
    except ValueError as e:
        return err(e)
    rows = payload.get("rows") or []
    formulas = payload.get("formulas") or {}
    try:
        wb = openpyxl.Workbook()
        ws = wb.active
        for row in rows:
            ws.append(row)
        for cell_ref, formula in formulas.items():
            ws[cell_ref] = formula
        os.makedirs(os.path.dirname(target), exist_ok=True)
        wb.save(target)
        return jsonify({"ok": True, "rows_written": len(rows)})
    except Exception as e:
        return err(f"Не удалось записать таблицу: {e}", status=500)


# ───────────────────────────── система / печать / сайты ──────────────────

@app.route("/api/system/info", methods=["GET"])
def api_system_info():
    if psutil is None:
        return missing_dep("psutil")
    try:
        battery = psutil.sensors_battery()
        disk = psutil.disk_usage(HERE)
        return jsonify({
            "ok": True,
            "cpu_percent": psutil.cpu_percent(interval=0.3),
            "ram_percent": psutil.virtual_memory().percent,
            "disk_percent": disk.percent,
            "disk_free_gb": round(disk.free / (1024 ** 3), 1),
            "battery_percent": battery.percent if battery else None,
            "battery_plugged": battery.power_plugged if battery else None,
        })
    except Exception as e:
        return err(str(e), status=500)


@app.route("/api/print", methods=["POST"])
def api_print():
    payload = request.get_json(force=True, silent=True) or {}
    try:
        target = safe_workspace_path(payload.get("path", ""))
    except ValueError as e:
        return err(e)
    if not os.path.isfile(target):
        return err("Файл не найден", status=404)
    try:
        if sys.platform.startswith("win"):
            os.startfile(target, "print")
        elif sys.platform == "darwin":
            subprocess.run(["lpr", target], check=True)
        else:
            subprocess.run(["lpr", target], check=True)
        return jsonify({"ok": True})
    except Exception as e:
        return err(f"Не удалось отправить на печать: {e}", status=502)


@app.route("/api/check_website", methods=["GET"])
def api_check_website():
    url = request.args.get("url", "")
    if not url:
        return err("Не указан url")
    try:
        t0 = time.time()
        res = requests.get(url, timeout=10, headers={"User-Agent": "Mozilla/5.0 py.py-checker"})
        ms = int((time.time() - t0) * 1000)
        return jsonify({"ok": True, "up": True, "status_code": res.status_code, "response_time_ms": ms})
    except Exception as e:
        return jsonify({"ok": True, "up": False, "error": str(e)})


@app.route("/api/browser/visit", methods=["POST"])
def api_browser_visit():
    if sync_playwright is None:
        return missing_dep("playwright (и затем: playwright install chromium)")
    payload = request.get_json(force=True, silent=True) or {}
    url = payload.get("url")
    click_selector = payload.get("click_selector")
    want_screenshot = bool(payload.get("screenshot"))
    if not url:
        return err("Не указан url")
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            page = browser.new_page()
            page.goto(url, timeout=30000)
            if click_selector:
                page.click(click_selector, timeout=10000)
                page.wait_for_load_state("networkidle", timeout=10000)
            text = page.inner_text("body")[:8000]
            screenshot_b64 = None
            if want_screenshot:
                screenshot_b64 = base64.b64encode(page.screenshot()).decode("ascii")
            browser.close()
        return jsonify({"ok": True, "text": text, "screenshot_base64": screenshot_b64})
    except Exception as e:
        return err(f"Ошибка headless-браузера: {e}", status=502)


# ───────────────────────────── управление компьютером ─────────────────────

def _computer_control_guard():
    if not CONFIG.get("computer_control_enabled", False):
        return err(
            f"Управление компьютером выключено в {CONFIG_PATH} "
            "(computer_control_enabled: false) — включите сознательно, если действительно хотите этим пользоваться.",
            status=403,
        )
    return None


@app.route("/api/computer/open_url", methods=["POST"])
def computer_open_url():
    guard = _computer_control_guard()
    if guard:
        return guard
    payload = request.get_json(force=True, silent=True) or {}
    webbrowser.open(payload.get("url", ""))
    return jsonify({"ok": True})


@app.route("/api/computer/open_app", methods=["POST"])
def computer_open_app():
    guard = _computer_control_guard()
    if guard:
        return guard
    payload = request.get_json(force=True, silent=True) or {}
    name = payload.get("name", "")
    try:
        if sys.platform.startswith("win"):
            os.startfile(name)
        elif sys.platform == "darwin":
            subprocess.Popen(["open", "-a", name])
        else:
            subprocess.Popen([name])
        return jsonify({"ok": True})
    except Exception as e:
        return err(f"Не удалось открыть приложение '{name}': {e}", status=502)


@app.route("/api/computer/click", methods=["POST"])
def computer_click():
    guard = _computer_control_guard()
    if guard:
        return guard
    if pyautogui is None:
        return missing_dep("pyautogui")
    payload = request.get_json(force=True, silent=True) or {}
    x, y = payload.get("x"), payload.get("y")
    clicks = 2 if payload.get("double") else 1
    pyautogui.click(x=x, y=y, clicks=clicks)
    return jsonify({"ok": True})


@app.route("/api/computer/type_text", methods=["POST"])
def computer_type_text():
    guard = _computer_control_guard()
    if guard:
        return guard
    if pyautogui is None:
        return missing_dep("pyautogui")
    payload = request.get_json(force=True, silent=True) or {}
    pyautogui.write(payload.get("text", ""), interval=0.02)
    return jsonify({"ok": True})


@app.route("/api/computer/press_key", methods=["POST"])
def computer_press_key():
    guard = _computer_control_guard()
    if guard:
        return guard
    if pyautogui is None:
        return missing_dep("pyautogui")
    payload = request.get_json(force=True, silent=True) or {}
    keys = payload.get("keys")
    if keys:
        pyautogui.hotkey(*keys)
    else:
        pyautogui.press(payload.get("key", "enter"))
    return jsonify({"ok": True})


@app.route("/api/computer/scroll", methods=["POST"])
def computer_scroll():
    guard = _computer_control_guard()
    if guard:
        return guard
    if pyautogui is None:
        return missing_dep("pyautogui")
    payload = request.get_json(force=True, silent=True) or {}
    pyautogui.scroll(int(payload.get("amount", 0)))
    return jsonify({"ok": True})


# ───────────────────────────── локальные .gguf модели ─────────────────────

_loaded_gguf_models = {}


@app.route("/api/localmodels/list", methods=["GET"])
def localmodels_list():
    models = [
        {"name": os.path.splitext(fn)[0]}
        for fn in sorted(os.listdir(LOCALMODELS_DIR))
        if fn.lower().endswith(".gguf")
    ]
    return jsonify({"ok": True, "models": models})


@app.route("/api/localmodels/upload", methods=["POST"])
def localmodels_upload():
    payload = request.get_json(force=True, silent=True) or {}
    name = payload.get("name") or "model"
    filename = payload.get("filename") or "model.zip"
    archive_b64 = payload.get("archive_base64", "")
    try:
        raw = base64.b64decode(archive_b64)
    except Exception as e:
        return err(f"Некорректный файл: {e}")
    tmp_path = os.path.join(LOCALMODELS_DIR, f"_upload_{int(time.time())}_{filename}")
    with open(tmp_path, "wb") as f:
        f.write(raw)
    try:
        gguf_path = None
        if filename.lower().endswith(".zip"):
            with zipfile.ZipFile(tmp_path) as zf:
                gguf_names = [n for n in zf.namelist() if n.lower().endswith(".gguf")]
                if not gguf_names:
                    return err("В архиве не найден файл .gguf")
                zf.extract(gguf_names[0], LOCALMODELS_DIR)
                gguf_path = os.path.join(LOCALMODELS_DIR, gguf_names[0])
        elif filename.lower().endswith(".rar"):
            if rarfile is None:
                return missing_dep("rarfile (+ системный unrar)")
            with rarfile.RarFile(tmp_path) as rf:
                gguf_names = [n for n in rf.namelist() if n.lower().endswith(".gguf")]
                if not gguf_names:
                    return err("В архиве не найден файл .gguf")
                rf.extract(gguf_names[0], LOCALMODELS_DIR)
                gguf_path = os.path.join(LOCALMODELS_DIR, gguf_names[0])
        elif filename.lower().endswith(".gguf"):
            gguf_path = os.path.join(LOCALMODELS_DIR, filename)
            shutil.move(tmp_path, gguf_path)
        else:
            return err("Ожидается .zip, .rar или .gguf файл")
        final_path = os.path.join(LOCALMODELS_DIR, f"{name}.gguf")
        if gguf_path and os.path.abspath(gguf_path) != os.path.abspath(final_path):
            shutil.move(gguf_path, final_path)
        return jsonify({"ok": True, "name": name})
    except Exception as e:
        return err(f"Не удалось распаковать модель: {e}", status=500)
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)


_GGUF_JOBS = {}
_GGUF_NAME = re.compile(r"^[A-Za-z0-9._-]{1,80}$")


def _gguf_url_ok(url):
    from urllib.parse import urlparse
    u = urlparse(url)
    host = (u.hostname or "").lower()
    if u.scheme == "https":
        return True
    return u.scheme == "http" and host in ("127.0.0.1", "localhost")      # http — только для локальных серверов


def _gguf_download(name, url):
    job = _GGUF_JOBS[name]
    part = os.path.join(LOCALMODELS_DIR, f"{name}.gguf.part")
    final = os.path.join(LOCALMODELS_DIR, f"{name}.gguf")
    try:
        with requests.get(url, stream=True, timeout=30, allow_redirects=True) as r:
            if r.status_code != 200:
                raise RuntimeError(f"HTTP {r.status_code}")
            job["total"] = int(r.headers.get("content-length") or 0)
            with open(part, "wb") as f:
                for chunk in r.iter_content(1 << 20):
                    if job.get("cancel"):
                        raise RuntimeError("отменено")
                    if not chunk:
                        continue
                    f.write(chunk)
                    job["done"] += len(chunk)
                    if job["done"] > 12 * 1024 ** 3:
                        raise RuntimeError("файл больше 12 ГБ")
        with open(part, "rb") as f:
            if f.read(4) != b"GGUF":
                raise RuntimeError("это не GGUF-файл (нет сигнатуры GGUF)")
        os.replace(part, final)
        job["status"] = "done"
        _loaded_gguf_models.pop(name, None)
    except Exception as e:
        job["status"] = "error"
        job["error"] = str(e)
        try:
            os.remove(part)
        except OSError:
            pass


@app.route("/api/localmodels/download_url", methods=["POST"])
def localmodels_download_url():
    p = request.get_json(force=True, silent=True) or {}
    name, url = str(p.get("name") or "").strip(), str(p.get("url") or "").strip()
    if not _GGUF_NAME.match(name):
        return err("Имя: латиница, цифры, точка, дефис, подчёркивание (до 80 символов)")
    if not _gguf_url_ok(url):
        return err("Нужна ссылка https:// (http допускается только для localhost)")
    if _GGUF_JOBS.get(name, {}).get("status") == "running":
        return err("Эта модель уже скачивается")
    os.makedirs(LOCALMODELS_DIR, exist_ok=True)
    _GGUF_JOBS[name] = {"status": "running", "done": 0, "total": 0, "error": None, "cancel": False}
    threading.Thread(target=_gguf_download, args=(name, url), daemon=True).start()
    return jsonify({"ok": True, "name": name})


@app.route("/api/localmodels/download_status", methods=["GET"])
def localmodels_download_status():
    return jsonify({"ok": True, "jobs": {k: {x: v[x] for x in ("status", "done", "total", "error")} for k, v in _GGUF_JOBS.items()}})


@app.route("/api/localmodels/download_cancel", methods=["POST"])
def localmodels_download_cancel():
    p = request.get_json(force=True, silent=True) or {}
    if p.get("name") in _GGUF_JOBS:
        _GGUF_JOBS[p["name"]]["cancel"] = True
    return jsonify({"ok": True})


@app.route("/api/localmodels/delete", methods=["POST"])
def localmodels_delete():
    payload = request.get_json(force=True, silent=True) or {}
    name = payload.get("name", "")
    path = os.path.join(LOCALMODELS_DIR, f"{name}.gguf")
    if not os.path.isfile(path):
        return err("Модель не найдена", status=404)
    os.remove(path)
    _loaded_gguf_models.pop(name, None)
    return jsonify({"ok": True})


@app.route("/api/localmodels/chat", methods=["POST"])
def localmodels_chat():
    if llama_cpp is None:
        return missing_dep("llama-cpp-python")
    payload = request.get_json(force=True, silent=True) or {}
    name = payload.get("name", "")
    messages = payload.get("messages") or []
    temperature = payload.get("temperature", 0.7)
    path = os.path.join(LOCALMODELS_DIR, f"{name}.gguf")
    if not os.path.isfile(path):
        return err("Модель не найдена", status=404)
    try:
        if name not in _loaded_gguf_models:
            _loaded_gguf_models[name] = llama_cpp.Llama(model_path=path, n_ctx=4096, verbose=False)
        llm = _loaded_gguf_models[name]
        result = llm.create_chat_completion(messages=messages, temperature=temperature)
        text = result["choices"][0]["message"]["content"]
        return jsonify({"ok": True, "text": text})
    except Exception as e:
        return err(f"Ошибка локальной модели: {e}", status=500)


# ───────────────────────────── Whisper (голосовой ввод) ────────────────────

_whisper_model = None


@app.route("/api/whisper/transcribe", methods=["POST"])
def api_whisper_transcribe():
    if whisper_module is None:
        return missing_dep("openai-whisper (+ системный ffmpeg)")
    global _whisper_model
    payload = request.get_json(force=True, silent=True) or {}
    b64 = payload.get("audio_base64", "")
    tmp_path = os.path.join(WORKSPACE, f"_whisper_{int(time.time())}.webm")
    try:
        with open(tmp_path, "wb") as f:
            f.write(base64.b64decode(b64))
        if _whisper_model is None:
            _whisper_model = whisper_module.load_model("base")
        result = _whisper_model.transcribe(tmp_path)
        return jsonify({"ok": True, "text": result.get("text", "").strip()})
    except Exception as e:
        return err(f"Ошибка распознавания: {e}", status=500)
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)


# ───────────────────────────── терминал (/api/term/*) ─────────────────────
# Используется инструментом ИИ terminal_exec и разделом Code++ в NOVA.
# В режиме «Alpine в браузере» команды выполняются внутри VM, изолированно от вашего компьютера.
# При запуске py.py на своём компьютере это обычная оболочка с правами вашего пользователя.

_TERM_JOBS = {}
_TERM_MAX_BUF = 2_000_000
_ENV_KEY = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


class _TermJob:
    def __init__(self, proc):
        self.proc = proc
        self.buf = bytearray()
        self.dropped = 0
        self.lock = threading.Lock()
        self.done = False
        self.code = None
        self.t0 = time.time()
        threading.Thread(target=self._pump, daemon=True).start()

    def _pump(self):
        try:
            while True:
                chunk = self.proc.stdout.read1(4096)
                if not chunk:
                    break
                with self.lock:
                    self.buf += chunk
                    extra = len(self.buf) - _TERM_MAX_BUF
                    if extra > 0:
                        del self.buf[:extra]
                        self.dropped += extra
        except Exception:
            pass
        try:
            self.code = self.proc.wait()
        finally:
            self.done = True

    def read_from(self, offset):
        with self.lock:
            start = max(0, int(offset) - self.dropped)
            data = bytes(self.buf[start:])
            return data.decode("utf-8", errors="replace"), self.dropped + len(self.buf)

    def kill(self):
        if self.done:
            return
        try:
            if os.name != "nt":
                import signal
                os.killpg(self.proc.pid, signal.SIGTERM)
            else:
                self.proc.kill()
        except Exception:
            try:
                self.proc.kill()
            except Exception:
                pass


def _term_spawn(command, cwd_rel, env_extra):
    if not command or not str(command).strip():
        raise ValueError("Пустая команда")
    cwd = safe_workspace_path(cwd_rel) if cwd_rel else WORKSPACE
    if not os.path.isdir(cwd):
        raise ValueError("Папка не найдена: " + str(cwd_rel))
    env = os.environ.copy()
    for k, v in (env_extra or {}).items():
        if _ENV_KEY.match(str(k)):
            env[str(k)] = str(v)
    kw = dict(shell=True, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
              stdin=subprocess.DEVNULL, env=env)
    if os.name != "nt":
        kw["start_new_session"] = True
    proc = subprocess.Popen(command, **kw)
    if len(_TERM_JOBS) > 40:
        for jid in [j for j, job in _TERM_JOBS.items() if job.done and time.time() - job.t0 > 1800]:
            _TERM_JOBS.pop(jid, None)
    job = _TermJob(proc)
    jid = secrets.token_hex(6)
    _TERM_JOBS[jid] = job
    return jid, job


@app.route("/api/term/exec", methods=["POST"])
def term_exec():
    p = request.get_json(force=True, silent=True) or {}
    timeout = max(1, min(int(p.get("timeout") or 60), 170))
    before = _ws_snapshot() if p.get("track") else None
    try:
        jid, job = _term_spawn(p.get("command"), p.get("cwd"), p.get("env"))
    except Exception as e:
        return err(str(e))
    deadline = time.time() + timeout
    while not job.done and time.time() < deadline:
        time.sleep(0.05)
    timed_out = not job.done
    if timed_out:
        job.kill()
        time.sleep(0.3)
    text, _ = job.read_from(0)
    res = {"ok": True, "output": text[-20000:], "truncated": len(text) > 20000,
           "exit_code": job.code, "timed_out": timed_out}
    if before is not None:
        res["changes"] = _ws_diff(before, _ws_snapshot())
    return jsonify(res)


@app.route("/api/term/start", methods=["POST"])
def term_start():
    p = request.get_json(force=True, silent=True) or {}
    try:
        jid, job = _term_spawn(p.get("command"), p.get("cwd"), p.get("env"))
    except Exception as e:
        return err(str(e))
    return jsonify({"ok": True, "id": jid})


@app.route("/api/term/poll", methods=["GET"])
def term_poll():
    job = _TERM_JOBS.get(request.args.get("id", ""))
    if not job:
        return err("Задача не найдена", status=404)
    text, nxt = job.read_from(request.args.get("from", "0") or 0)
    return jsonify({"ok": True, "output": text, "next": nxt, "done": job.done, "exit_code": job.code})


@app.route("/api/term/kill", methods=["POST"])
def term_kill():
    p = request.get_json(force=True, silent=True) or {}
    job = _TERM_JOBS.get(p.get("id", ""))
    if not job:
        return err("Задача не найдена", status=404)
    job.kill()
    return jsonify({"ok": True})


# ───────────────────── сервис VM: workspace, сеть, диагностика, PTY, изменения файлов ─────────────────────
# Эти эндпоинты использует NOVA: сохранение workspace между запусками Alpine, включение сети,
# вкладка «Терминал» и показ diff с отменой после команд ИИ.
import tarfile

_WS_SKIP = {"node_modules", "__pycache__", ".cache", ".git"}
_WS_MAX_BYTES = 60 * 1024 * 1024


@app.route("/api/vm/ws_export", methods=["GET"])
def vm_ws_export():
    os.makedirs(WORKSPACE, exist_ok=True)
    buf = io.BytesIO()
    total = 0
    with tarfile.open(fileobj=buf, mode="w:gz") as tf:
        for root, dirs, files in os.walk(WORKSPACE):
            dirs[:] = [d for d in dirs if d not in _WS_SKIP]
            for fn in files:
                full = os.path.join(root, fn)
                if os.path.islink(full):
                    continue
                total += os.path.getsize(full)
                if total > _WS_MAX_BYTES:
                    return err("Workspace больше 60 МБ — сохранение пропущено", status=413)
                tf.add(full, arcname=os.path.relpath(full, WORKSPACE))
    return Response(buf.getvalue(), mimetype="application/gzip")


@app.route("/api/vm/ws_import", methods=["POST"])
def vm_ws_import():
    data = request.get_data()
    if not data:
        return err("Пустой архив")
    n = 0
    try:
        with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tf:
            for m in tf.getmembers():
                if not m.isfile():
                    continue
                try:
                    dest = safe_workspace_path(m.name)
                except ValueError:
                    continue
                os.makedirs(os.path.dirname(dest), exist_ok=True)
                with tf.extractfile(m) as src, open(dest, "wb") as out:
                    shutil.copyfileobj(src, out)
                n += 1
    except Exception as e:
        return err(str(e))
    return jsonify({"ok": True, "files": n})


@app.route("/api/vm/net_up", methods=["POST"])
def vm_net_up():
    if os.name == "nt":
        return err("Только внутри Alpine")
    cmds = ("ip link set lo up; ip link set eth0 up 2>&1; (udhcpc -i eth0 -n -q -t 5 2>&1 || true); "
            "ip -4 addr show eth0 2>&1 | head -3; head -3 /etc/resolv.conf 2>&1")
    try:
        p = subprocess.run(cmds, shell=True, capture_output=True, text=True, timeout=40)
        return jsonify({"ok": True, "output": (p.stdout + p.stderr)[-3000:]})
    except Exception as e:
        return err(str(e))


@app.route("/api/vm/diag", methods=["GET"])
def vm_diag():
    info = {"python": sys.version.split()[0], "platform": sys.platform, "tools": {}}
    for t in ("node", "npm", "git", "sqlite3", "pip", "pip3"):
        info["tools"][t] = shutil.which(t) is not None
    try:
        info["mem"] = open("/proc/meminfo").read().split("\n")[:3]
        info["uptime_sec"] = float(open("/proc/uptime").read().split()[0])
    except Exception:
        pass
    files = size = 0
    for root, _, fs in os.walk(WORKSPACE):
        for fn in fs:
            files += 1
            try:
                size += os.path.getsize(os.path.join(root, fn))
            except OSError:
                pass
    info["workspace"] = {"files": files, "bytes": size}
    try:
        info["net"] = subprocess.run("ip -4 addr show eth0 2>&1 | head -3", shell=True, capture_output=True,
                                     text=True, timeout=5).stdout.strip()
    except Exception:
        info["net"] = ""
    return jsonify({"ok": True, "info": info})


# ── снимки workspace и diff (для отмены правок ИИ) ──

def _ws_snapshot(limit=3000):
    snap = {}
    for root, dirs, files in os.walk(WORKSPACE):
        dirs[:] = [d for d in dirs if d not in _WS_SKIP]
        for fn in files:
            full = os.path.join(root, fn)
            try:
                st = os.stat(full)
            except OSError:
                continue
            ent = {"size": st.st_size, "mt": st.st_mtime_ns, "text": None}
            if st.st_size <= 100_000:
                try:
                    with open(full, "rb") as f:
                        raw = f.read()
                    if b"\0" not in raw:
                        ent["text"] = raw.decode("utf-8")
                except Exception:
                    pass
            snap[os.path.relpath(full, WORKSPACE).replace(os.sep, "/")] = ent
            if len(snap) >= limit:
                return snap
    return snap


def _ws_diff(before, after, max_items=40):
    out = []
    for rel in sorted(set(before) | set(after)):
        b, a = before.get(rel), after.get(rel)
        if b and a and b["size"] == a["size"] and b["mt"] == a["mt"]:
            continue
        if b and a and b["text"] is not None and b["text"] == a["text"]:
            continue
        if not b:
            out.append({"path": rel, "status": "created", "before": None, "after": a["text"], "undoable": True})
        elif not a:
            out.append({"path": rel, "status": "deleted", "before": b["text"], "after": None,
                        "undoable": b["text"] is not None})
        else:
            out.append({"path": rel, "status": "modified", "before": b["text"], "after": a["text"],
                        "undoable": b["text"] is not None})
        if len(out) >= max_items:
            break
    return out


# ── PTY-терминал (Linux / Alpine) ──

_PTYS = {}


class _PtyJob:
    def __init__(self, master, proc):
        self.master, self.proc = master, proc
        self.buf = bytearray()
        self.dropped = 0
        self.lock = threading.Lock()
        self.done = False
        self.t0 = time.time()
        threading.Thread(target=self._pump, daemon=True).start()

    def _pump(self):
        while True:
            try:
                chunk = os.read(self.master, 4096)
            except OSError:
                break
            if not chunk:
                break
            with self.lock:
                self.buf += chunk
                extra = len(self.buf) - 1_000_000
                if extra > 0:
                    del self.buf[:extra]
                    self.dropped += extra
        self.done = True

    def read_from(self, offset):
        with self.lock:
            start = max(0, int(offset) - self.dropped)
            return bytes(self.buf[start:]).decode("utf-8", errors="replace"), self.dropped + len(self.buf)

    def kill(self):
        try:
            import signal
            os.killpg(self.proc.pid, signal.SIGHUP)
        except Exception:
            try:
                self.proc.kill()
            except Exception:
                pass
        try:
            os.close(self.master)
        except OSError:
            pass
        self.done = True


@app.route("/api/pty/open", methods=["POST"])
def pty_open():
    if os.name == "nt":
        return err("Интерактивный терминал доступен только в Linux (Alpine в NOVA или WSL)")
    import fcntl, pty, termios
    p = request.get_json(force=True, silent=True) or {}
    if len([j for j in _PTYS.values() if not j.done]) >= 4:
        return err("Слишком много открытых терминалов")
    try:
        cwd = safe_workspace_path(p["cwd"]) if p.get("cwd") else WORKSPACE
    except ValueError as e:
        return err(e)
    os.makedirs(cwd, exist_ok=True)
    master, slave = pty.openpty()
    env = os.environ.copy()
    env.update({"TERM": "dumb", "PS1": "\\w $ "})
    proc = subprocess.Popen(["/bin/sh", "-i"], stdin=slave, stdout=slave, stderr=slave, cwd=cwd, env=env,
                            start_new_session=True, close_fds=True,
                            preexec_fn=lambda: fcntl.ioctl(0, termios.TIOCSCTTY, 0))
    os.close(slave)
    jid = secrets.token_hex(6)
    _PTYS[jid] = _PtyJob(master, proc)
    return jsonify({"ok": True, "id": jid})


@app.route("/api/pty/write", methods=["POST"])
def pty_write():
    p = request.get_json(force=True, silent=True) or {}
    job = _PTYS.get(p.get("id", ""))
    if not job or job.done:
        return err("Терминал закрыт", status=404)
    try:
        os.write(job.master, str(p.get("data", "")).encode("utf-8"))
    except OSError as e:
        return err(str(e))
    return jsonify({"ok": True})


@app.route("/api/pty/poll", methods=["GET"])
def pty_poll():
    job = _PTYS.get(request.args.get("id", ""))
    if not job:
        return err("Терминал не найден", status=404)
    text, nxt = job.read_from(request.args.get("from", "0") or 0)
    return jsonify({"ok": True, "output": text, "next": nxt, "done": job.done})


@app.route("/api/pty/kill", methods=["POST"])
def pty_kill():
    p = request.get_json(force=True, silent=True) or {}
    job = _PTYS.get(p.get("id", ""))
    if job:
        job.kill()
    return jsonify({"ok": True})


# ───────────────────── Джарвис: файлы системы и телефон (Termux) ─────────────────────
# Всё ВЫКЛЮЧЕНО по умолчанию. Включается в py_config.json:
#   "system_fs_enabled": true,                         доступ к файлам вне workspace/
#   "system_roots": ["/storage/emulated/0", "~/Documents"],   разрешённые папки (по умолчанию: домашняя папка и память телефона)
#   "termux_enabled": true,                            вызовы Termux:API (только на Android в Termux)
# Работает там, где запущен py.py: на ПК — файлы ПК, в Termux на телефоне — файлы телефона.

import shutil as _shutil


def _sys_roots():
    roots = CONFIG.get("system_roots") or []
    if not roots:
        roots = [os.path.expanduser("~")]
        for extra in ("/storage/emulated/0", "/sdcard"):
            if os.path.isdir(extra):
                roots.append(extra)
    out = []
    for r in roots:
        try:
            out.append(os.path.realpath(os.path.expanduser(str(r))))
        except Exception:
            pass
    return out


def _sys_guard():
    if not CONFIG.get("system_fs_enabled", False):
        return err(f"Доступ к файлам системы выключен в {CONFIG_PATH} (system_fs_enabled: false). "
                   "Включите его осознанно и при необходимости задайте system_roots.", status=403)
    return None


def _sys_path(p):
    """Абсолютный путь, гарантированно внутри разрешённых папок (symlink-побеги отсекаются realpath)."""
    if not p:
        raise ValueError("Не указан путь")
    full = os.path.realpath(os.path.expanduser(str(p)))
    for r in _sys_roots():
        if full == r or full.startswith(r.rstrip(os.sep) + os.sep):
            return full
    raise ValueError("Путь вне разрешённых папок. Разрешены: " + ", ".join(_sys_roots()))


@app.route("/api/sys/roots", methods=["GET"])
def sys_roots():
    g = _sys_guard()
    if g:
        return g
    return jsonify({"ok": True, "roots": _sys_roots()})


@app.route("/api/sys/ls", methods=["POST"])
def sys_ls():
    g = _sys_guard()
    if g:
        return g
    p = request.get_json(force=True, silent=True) or {}
    try:
        full = _sys_path(p.get("path") or _sys_roots()[0])
        if not os.path.isdir(full):
            return err("Это не папка", status=400)
        items = []
        for name in sorted(os.listdir(full))[:300]:
            fp = os.path.join(full, name)
            try:
                st = os.stat(fp)
                items.append({"name": name, "kind": "dir" if os.path.isdir(fp) else "file", "size": st.st_size, "mtime": int(st.st_mtime)})
            except OSError:
                items.append({"name": name, "kind": "?", "size": 0, "mtime": 0})
        return jsonify({"ok": True, "path": full, "items": items})
    except ValueError as e:
        return err(str(e), status=403)
    except Exception as e:
        return err(str(e))


@app.route("/api/sys/read", methods=["POST"])
def sys_read():
    g = _sys_guard()
    if g:
        return g
    p = request.get_json(force=True, silent=True) or {}
    try:
        full = _sys_path(p.get("path"))
        if not os.path.isfile(full):
            return err("Файл не найден", status=404)
        size = os.path.getsize(full)
        if p.get("binary"):
            if size > 5 * 1024 * 1024:
                return err("Файл больше 5 МБ", status=413)
            with open(full, "rb") as f:
                return jsonify({"ok": True, "path": full, "size": size, "base64": base64.b64encode(f.read()).decode()})
        if size > 300_000:
            return err(f"Файл слишком большой для чтения как текст ({size // 1024} КБ, лимит 300 КБ)", status=413)
        with open(full, "rb") as f:
            raw = f.read()
        if b"\0" in raw:
            return err("Бинарный файл — используйте binary: true", status=415)
        return jsonify({"ok": True, "path": full, "size": size, "content": raw.decode("utf-8", errors="replace")})
    except ValueError as e:
        return err(str(e), status=403)
    except Exception as e:
        return err(str(e))


@app.route("/api/sys/write", methods=["POST"])
def sys_write():
    g = _sys_guard()
    if g:
        return g
    p = request.get_json(force=True, silent=True) or {}
    try:
        full = _sys_path(p.get("path"))
        data = p.get("content")
        if data is None and p.get("base64") is None:
            return err("Нет содержимого")
        raw = base64.b64decode(p["base64"]) if p.get("base64") is not None else str(data).encode("utf-8")
        if len(raw) > 10 * 1024 * 1024:
            return err("Больше 10 МБ", status=413)
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, "ab" if p.get("append") else "wb") as f:
            f.write(raw)
        return jsonify({"ok": True, "path": full, "bytes": len(raw)})
    except ValueError as e:
        return err(str(e), status=403)
    except Exception as e:
        return err(str(e))


@app.route("/api/sys/mkdir", methods=["POST"])
def sys_mkdir():
    g = _sys_guard()
    if g:
        return g
    p = request.get_json(force=True, silent=True) or {}
    try:
        full = _sys_path(p.get("path"))
        os.makedirs(full, exist_ok=True)
        return jsonify({"ok": True, "path": full})
    except ValueError as e:
        return err(str(e), status=403)
    except Exception as e:
        return err(str(e))


@app.route("/api/sys/rm", methods=["POST"])
def sys_rm():
    g = _sys_guard()
    if g:
        return g
    p = request.get_json(force=True, silent=True) or {}
    try:
        full = _sys_path(p.get("path"))
        if full in _sys_roots():
            return err("Корневую разрешённую папку удалять нельзя", status=403)
        if os.path.isdir(full):
            os.rmdir(full)                      # только пустые папки: рекурсивного удаления нет намеренно
        elif os.path.isfile(full):
            os.remove(full)
        else:
            return err("Не найдено", status=404)
        return jsonify({"ok": True, "path": full})
    except ValueError as e:
        return err(str(e), status=403)
    except OSError as e:
        return err(f"Не удалось удалить (папка должна быть пустой): {e}")
    except Exception as e:
        return err(str(e))


# ── Termux:API (телефон на Android) ──
_NUM = re.compile(r"^\+?[0-9 ()\-]{3,20}$")


def _termux_argv(cmd, a):
    """Строгий белый список: никакого shell, аргументы проверяются."""
    s = lambda k, n=2000: str(a.get(k, ""))[:n]
    if cmd == "battery":      return ["termux-battery-status"], None
    if cmd == "location":     return ["termux-location", "-p", "network" if a.get("provider") != "gps" else "gps", "-r", "once"], None
    if cmd == "clipboard_get": return ["termux-clipboard-get"], None
    if cmd == "clipboard_set": return ["termux-clipboard-set"], s("text")
    if cmd == "notification": return ["termux-notification", "-t", s("title", 200) or "NOVA", "-c", s("text", 1000)], None
    if cmd == "speak":        return ["termux-tts-speak", s("text", 1000)], None
    if cmd == "vibrate":      return ["termux-vibrate", "-d", str(max(50, min(int(a.get("ms") or 300), 3000)))], None
    if cmd == "torch":        return ["termux-torch", "on" if a.get("on", True) else "off"], None
    if cmd == "wifi":         return ["termux-wifi-connectioninfo"], None
    if cmd == "volume":       return ["termux-volume"], None
    if cmd == "contacts":     return ["termux-contact-list"], None
    if cmd == "sms_list":     return ["termux-sms-list", "-l", str(max(1, min(int(a.get("limit") or 10), 50)))], None
    if cmd == "sms_send":
        n = s("number", 30)
        if not _NUM.match(n):
            raise ValueError("Неверный номер телефона")
        return ["termux-sms-send", "-n", n, s("text", 1000)], None
    if cmd == "call":
        n = s("number", 30)
        if not _NUM.match(n):
            raise ValueError("Неверный номер телефона")
        return ["termux-telephony-call", n], None
    if cmd == "open_url":
        u = s("url", 2000)
        if not re.match(r"^(https?|tel|sms|mailto|geo|market|whatsapp|tg|intent)[:]", u, re.I):
            raise ValueError("Разрешены ссылки https/tel/sms/mailto/geo/market/whatsapp/tg")
        return ["termux-open-url", u], None
    if cmd == "photo":
        path = os.path.join(WORKSPACE, "photo_" + secrets.token_hex(4) + ".jpg")
        return ["termux-camera-photo", "-c", "1" if a.get("front") else "0", path], None
    raise ValueError("Неизвестная команда Termux: " + str(cmd))


@app.route("/api/termux/run", methods=["POST"])
def termux_run():
    if not CONFIG.get("termux_enabled", False):
        return err(f"Termux:API выключен в {CONFIG_PATH} (termux_enabled: false).", status=403)
    p = request.get_json(force=True, silent=True) or {}
    cmd = str(p.get("cmd") or "")
    try:
        argv, stdin = _termux_argv(cmd, p.get("args") or {})
    except (ValueError, TypeError) as e:
        return err(str(e), status=400)
    if not _shutil.which(argv[0]):
        return err(f"{argv[0]} не найден. Нужны Termux и пакет termux-api (pkg install termux-api) + приложение Termux:API.", status=501)
    try:
        r = subprocess.run(argv, input=stdin, capture_output=True, text=True, timeout=30)
    except subprocess.TimeoutExpired:
        return err("Команда не ответила за 30 с (возможно, нужно выдать разрешение приложению Termux:API)", status=504)
    out = (r.stdout or "").strip()
    parsed = None
    try:
        parsed = json.loads(out) if out[:1] in "[{" else None
    except Exception:
        pass
    return jsonify({"ok": r.returncode == 0, "output": out[:8000], "json": parsed, "error": (r.stderr or "").strip()[:500] or None})


# ───────────────────────────── запуск ──────────────────────────────────────

if __name__ == "__main__":
    print(f"py.py слушает на http://127.0.0.1:{PORT}  (только локально)")
    print(f"Папка для файлов ИИ:      {WORKSPACE}")
    print(f"Папка локальных .gguf:    {LOCALMODELS_DIR}")
    print(f"Папка скачанных видео:    {DOWNLOADS_DIR}")
    print(f"Настройки (SMTP и т.п.):  {CONFIG_PATH}")
    print()
    print("ТОКЕН ДОСТУПА (вставьте в NOVA → Настройки → py.py → «Токен доступа»):")
    print(f"    {CONFIG['token']}")
    print()
    app.run(host="127.0.0.1", port=PORT, threaded=True)
