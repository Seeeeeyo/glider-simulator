#!/usr/bin/env python3
"""Serves the Glider Simulator and relays live 30 Hz telemetry to iPad / tablet
instrument panels and optional Raspberry Pi Pico 2 stick force-feel servos.

Standard library only — zero packages required. Run from the project root:

    python3 panel/panel_server.py [port] [--pico /dev/ttyACM1 | --pico auto]

Endpoints:
    GET  /                  Main 3D Glider Simulator (PC display)
    GET  /panel/            Millimeter-calibrated iPad Bezel Instrument Panel
    GET  /status            JSON status (iPad LAN URL, connected SSE panels, Pico link)
    POST /telemetry         30 Hz telemetry ingest from simulator
    GET  /telemetry.stream  30 Hz Server-Sent Events stream for iPad / remote panels
"""
import base64
import glob
import hashlib
import json
import os
import socket
import struct
import sys
import threading
import time
import urllib.parse
import uuid
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

# Ensure working directory is always the simulator root (parent of panel/)
ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if os.path.isfile(os.path.join(ROOT_DIR, "index.html")):
    os.chdir(ROOT_DIR)

latest = {"data": None, "seq": 0, "updated": 0.0}
pico = {"path": None, "resolved": None, "fd": None, "last": 0.0, "ok": False}
clients = {"count": 0}
server_info = {"port": 8000, "lan": "localhost"}
changed = threading.Condition()

# Local LAN Multiplayer Rooms (speaks identical /mp WebSocket protocol as Cloudflare Durable Objects)
mp_lock = threading.Lock()
mp_rooms = {}  # room_name -> {"peers": {id: peer_dict}, "chat": [], "race": None}


def _clean_room(raw):
    s = "".join(ch for ch in str(raw or "GLOBAL").strip().upper() if ch.isalnum() or ch in "_-")[:24]
    return s or "GLOBAL"


def _ws_send_text(sock, send_lock, text):
    data = text.encode("utf-8")
    n = len(data)
    if n < 126:
        hdr = struct.pack("!BB", 0x81, n)
    elif n < 65536:
        hdr = struct.pack("!BBH", 0x81, 126, n)
    else:
        hdr = struct.pack("!BBQ", 0x81, 127, n)
    with send_lock:
        sock.sendall(hdr + data)


def _ws_read_exact(sock, n):
    buf = bytearray()
    while len(buf) < n:
        chunk = sock.recv(n - len(buf))
        if not chunk:
            raise ConnectionError("EOF")
        buf.extend(chunk)
    return bytes(buf)


def _ws_read_frame(sock):
    b1, b2 = _ws_read_exact(sock, 2)
    opcode = b1 & 0x0F
    masked = (b2 & 0x80) != 0
    length = b2 & 0x7F
    if length == 126:
        (length,) = struct.unpack("!H", _ws_read_exact(sock, 2))
    elif length == 127:
        (length,) = struct.unpack("!Q", _ws_read_exact(sock, 8))
    if length > 65536:
        raise ValueError("Frame too large")
    mask = _ws_read_exact(sock, 4) if masked else b""
    payload = bytearray(_ws_read_exact(sock, length))
    if masked:
        for i in range(length):
            payload[i] ^= mask[i & 3]
    return opcode, bytes(payload)


def _mp_broadcast(room_obj, payload, exclude_id=None):
    dead = []
    for pid, p in list(room_obj["peers"].items()):
        if pid == exclude_id:
            continue
        try:
            _ws_send_text(p["sock"], p["lock"], payload)
        except OSError:
            dead.append(pid)
    for pid in dead:
        room_obj["peers"].pop(pid, None)


def detect_pico_port():
    """Find the Pico's second USB CDC data port on Linux (/dev/ttyACM1) or macOS (/dev/cu.usbmodem*)."""
    candidates = sorted(glob.glob("/dev/ttyACM*")) + sorted(glob.glob("/dev/cu.usbmodem*"))
    if len(candidates) >= 2:
        return candidates[1]  # second CDC port is usb_cdc.data
    return candidates[0] if candidates else None


def send_feel(data):
    """Forward dynamic-pressure stiffness q (0..1) and trim (-1..1) to Pico at up to 20 Hz."""
    if not pico["path"] or "q" not in data or time.monotonic() - pico["last"] < 0.05:
        return
    pico["last"] = time.monotonic()
    target = detect_pico_port() if pico["path"] == "auto" else pico["path"]
    pico["resolved"] = target
    if not target:
        pico["ok"] = False
        return
    try:
        if pico["fd"] is None:
            pico["fd"] = os.open(target, os.O_WRONLY | os.O_NOCTTY | os.O_NONBLOCK)
        line = b"F %.3f %.3f\n" % (float(data["q"]), float(data.get("trim", 0.0)))
        os.write(pico["fd"], line)
        pico["ok"] = True
    except (OSError, ValueError, TypeError):
        pico["ok"] = False
        if pico["fd"] is not None:
            try:
                os.close(pico["fd"])
            except OSError:
                pass
        pico["fd"] = None


class Handler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def do_POST(self):
        if self.path.split("?")[0] != "/telemetry":
            self.send_error(404)
            return
        try:
            length = min(int(self.headers.get("Content-Length", 0)), 8192)
            body = self.rfile.read(length)
            data = json.loads(body)
            if not isinstance(data, dict):
                raise ValueError
        except (ValueError, OSError):
            self.send_error(400)
            return
        with changed:
            latest["data"] = data
            latest["seq"] += 1
            latest["updated"] = time.monotonic()
            changed.notify_all()
        send_feel(data)
        self.send_response(204)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        route = self.path.split("?")[0]
        if route == "/status":
            payload = json.dumps({
                "panelUrl": f"http://{server_info['lan']}:{server_info['port']}/panel/",
                "simUrl": f"http://localhost:{server_info['port']}/",
                "clients": clients["count"],
                "picoPort": pico["resolved"] or pico["path"],
                "picoConnected": pico["ok"],
                "telemetryLive": (time.monotonic() - latest["updated"]) < 2.0 if latest["updated"] else False,
            }).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return

        if route == "/mp" or route == "/api/room":
            qs = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            room_name = _clean_room((qs.get("room") or ["GLOBAL"])[0])
            if (self.headers.get("Upgrade") or "").lower() != "websocket":
                with mp_lock:
                    r_obj = mp_rooms.get(room_name, {"peers": {}, "race": None})
                    pilots = [p["meta"] for p in r_obj["peers"].values()]
                    body = json.dumps({"ok": True, "room": room_name, "count": len(pilots), "pilots": pilots, "race": r_obj.get("race")}).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Access-Control-Allow-Origin", "*")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return

            key = (self.headers.get("Sec-WebSocket-Key") or "").strip()
            if not key:
                self.send_error(400)
                return
            accept = base64.b64encode(hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest()).decode()
            self.send_response(101, "Switching Protocols")
            self.send_header("Upgrade", "websocket")
            self.send_header("Connection", "Upgrade")
            self.send_header("Sec-WebSocket-Accept", accept)
            self.end_headers()
            self.wfile.flush()

            sock = self.connection
            sock.settimeout(90.0)
            send_lock = threading.Lock()
            pid = uuid.uuid4().hex[:8]
            meta = {
                "id": pid,
                "room": room_name,
                "cs": ((qs.get("cs") or [f"PILOT-{pid[:3].upper()}"])[0])[:14],
                "plane": ((qs.get("plane") or ["ask21"])[0])[:16],
                "apt": ((qs.get("apt") or ["LSGS"])[0])[:12],
                "aptName": ((qs.get("aptName") or ["Sion"])[0])[:28],
                "s": None,
            }

            with mp_lock:
                room_obj = mp_rooms.setdefault(room_name, {"peers": {}, "chat": [], "race": None})
                existing = [p["meta"] for p in room_obj["peers"].values()]
                chat_hist = list(room_obj["chat"][-16:])
                cur_race = room_obj["race"]
                room_obj["peers"][pid] = {"sock": sock, "lock": send_lock, "meta": meta}

            try:
                _ws_send_text(sock, send_lock, json.dumps({
                    "t": "welcome", "id": pid, "room": room_name,
                    "peers": existing, "chat": chat_hist, "race": cur_race,
                    "serverTs": int(time.time() * 1000),
                }))
                with mp_lock:
                    _mp_broadcast(room_obj, json.dumps({"t": "join", "peer": meta}), exclude_id=pid)

                while True:
                    opcode, raw_bytes = _ws_read_frame(sock)
                    if opcode == 0x8:  # close
                        break
                    if opcode == 0x9:  # ping -> pong
                        with send_lock:
                            sock.sendall(struct.pack("!BB", 0x8A, len(raw_bytes)) + raw_bytes)
                        continue
                    if opcode != 0x1:
                        continue
                    msg = json.loads(raw_bytes.decode("utf-8", errors="ignore"))
                    t = msg.get("t")
                    now_ms = int(time.time() * 1000)
                    if t == "ping":
                        _ws_send_text(sock, send_lock, json.dumps({"t": "pong", "c": msg.get("c"), "s": now_ms}))
                    elif t == "hello":
                        with mp_lock:
                            for k, lim in (("cs", 14), ("plane", 16), ("apt", 12), ("aptName", 28)):
                                if msg.get(k):
                                    meta[k] = str(msg[k])[:lim]
                            _mp_broadcast(room_obj, json.dumps({"t": "meta", "id": pid, "cs": meta["cs"], "plane": meta["plane"], "apt": meta["apt"], "aptName": meta["aptName"]}), exclude_id=pid)
                    elif t == "s":
                        with mp_lock:
                            for k, lim in (("cs", 14), ("plane", 16), ("apt", 12), ("aptName", 28)):
                                if msg.get(k):
                                    meta[k] = str(msg[k])[:lim]
                            st = {k: msg.get(k, 0) for k in ("lat", "lon", "alt", "vn", "ve", "vd", "r", "p", "h", "ias", "vs", "rpm", "thr", "flp", "brk", "gr", "ail", "elv", "rud", "gLoad", "gnd", "smk", "firing", "tugId")}
                            meta["s"] = st
                            pkt = {"t": "s", "id": pid, "cs": meta["cs"], "plane": meta["plane"], "apt": meta["apt"], "aptName": meta["aptName"]}
                            pkt.update(st)
                            _mp_broadcast(room_obj, json.dumps(pkt), exclude_id=pid)
                    elif t == "chat":
                        txt = str(msg.get("text") or "").strip()[:180]
                        if txt:
                            entry = {"id": pid, "cs": meta["cs"], "plane": meta["plane"], "text": txt, "ts": now_ms}
                            with mp_lock:
                                room_obj["chat"].append(entry)
                                room_obj["chat"] = room_obj["chat"][-30:]
                                _mp_broadcast(room_obj, json.dumps({"t": "chat", **entry}))
                    elif t == "tow":
                        with mp_lock:
                            _mp_broadcast(room_obj, json.dumps({
                                "t": "tow", "action": str(msg.get("action") or "sync")[:12],
                                "gliderId": str(msg.get("gliderId") or pid)[:12], "gliderCs": meta["cs"],
                                "tugId": str(msg.get("tugId") or "")[:12],
                                "tension": int(msg.get("tension") or 0),
                                "reason": str(msg.get("reason") or "")[:60],
                            }))
                    elif t == "race":
                        act = msg.get("action")
                        with mp_lock:
                            if act == "start" and isinstance(msg.get("waypoints"), list):
                                room_obj["race"] = {
                                    "id": uuid.uuid4().hex[:6], "hostId": pid, "hostCs": meta["cs"],
                                    "apt": str(msg.get("apt") or meta["apt"])[:12],
                                    "siteName": str(msg.get("siteName") or meta["aptName"])[:28],
                                    "lat0": float(msg.get("lat0") or 0), "lon0": float(msg.get("lon0") or 0),
                                    "heading": float(msg.get("heading") or 0),
                                    "waypoints": msg["waypoints"][:6], "goAt": now_ms + 5000, "standings": {},
                                }
                                _mp_broadcast(room_obj, json.dumps({"t": "race", "action": "start", "race": room_obj["race"], "serverTs": now_ms}))
                            elif act == "progress" and room_obj.get("race"):
                                room_obj["race"]["standings"][pid] = {
                                    "id": pid, "cs": meta["cs"], "plane": meta["plane"],
                                    "activeIdx": int(msg.get("activeIdx") or 0),
                                    "distRemKm": round(float(msg.get("distRemKm") or 0), 1),
                                    "speedKmh": int(msg.get("speedKmh") or 0),
                                    "finishedMs": int(msg.get("finishedMs") or 0),
                                }
                                _mp_broadcast(room_obj, json.dumps({"t": "race", "action": "standings", "raceId": room_obj["race"]["id"], "standings": list(room_obj["race"]["standings"].values())}))
                            elif act == "stop":
                                room_obj["race"] = None
                                _mp_broadcast(room_obj, json.dumps({"t": "race", "action": "stop", "byCs": meta["cs"]}))
            except (OSError, ValueError, ConnectionError):
                pass
            finally:
                with mp_lock:
                    if pid in room_obj["peers"]:
                        room_obj["peers"].pop(pid, None)
                        _mp_broadcast(room_obj, json.dumps({"t": "leave", "id": pid, "cs": meta["cs"]}))
            self.close_connection = True
            return

        if route != "/telemetry.stream":
            return super().do_GET()

        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        clients["count"] += 1
        seen = -1 if latest["data"] is not None else latest["seq"]
        try:
            while True:
                with changed:
                    changed.wait_for(lambda: latest["seq"] != seen, timeout=5)
                    seq, data = latest["seq"], latest["data"]
                if seq == seen:
                    self.wfile.write(b": waiting\n\n")
                else:
                    seen = seq
                    self.wfile.write(b"data: " + json.dumps(data).encode() + b"\n\n")
                self.wfile.flush()
                time.sleep(0.02)
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass
        finally:
            clients["count"] = max(0, clients["count"] - 1)
        self.close_connection = True


def lan_address():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))
        return s.getsockname()[0]
    except OSError:
        return "localhost"
    finally:
        s.close()


if __name__ == "__main__":
    args = sys.argv[1:]
    if "--pico" in args:
        i = args.index("--pico")
        pico["path"] = args[i + 1] if i + 1 < len(args) else "auto"
        del args[i:i + 2]
    port = int(args[0]) if args else 8000
    lan = lan_address()
    server_info["port"] = port
    server_info["lan"] = lan
    ThreadingHTTPServer.allow_reuse_address = True
    server = ThreadingHTTPServer(("0.0.0.0", port), Handler)
    server.daemon_threads = True
    print(f"Simulator:   http://localhost:{port}/")
    print(f"iPad Panel:  http://{lan}:{port}/panel/   (open in Safari on the same Wi-Fi)")
    print(f"Controller:  http://localhost:{port}/firmware/gamepad_test.html")
    print("Force feel:  " + (f"sending to {pico['path']}" if pico["path"] else "WebSerial or add --pico auto / --pico /dev/ttyACM1"))
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
