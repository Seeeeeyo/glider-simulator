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
import glob
import json
import os
import socket
import sys
import threading
import time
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
