#!/usr/bin/env python3
"""Frame Advantage — a local-first AI gaming coach for Roblox Rivals and Minecraft.

Runs on the Python standard library alone. No pip installs, no npm, no CDNs.
The browser talks only to this server; this server talks to Ollama.
"""

from __future__ import annotations

import argparse
import os
import socket
import sys
import threading
import time
import webbrowser

ROOT = os.path.dirname(os.path.abspath(__file__))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from http.server import ThreadingHTTPServer  # noqa: E402

from server.context import Context  # noqa: E402
from server.httpd import make_handler  # noqa: E402

BANNER = r"""
  ______ ____   ___  __  ___ ______   ___   _   __ __  __  _____ ____  ___   ____________
 |  ____|  _ \ / _ \|  \/  |/ ____\ \ / / | | |  \/  |/ _ \|  ___|  _ \|  _ \|  _ \_   _|
 | |__  | |_) | | | | \  / |  __|  \ V /  | |_| | \  / | | | | |_  | |_) | |_) | |_) || |
 |  __| |  _ <| |_| | |\/| | |___   | |   |  _  | |\/| | |_| |  _| |  __/|  __/|  __/ | |
 |_|    |_| \_\\___/|_|  |_|_____|  |_|   |_| |_|_|  |_|\___/|_|   |_|   |_|   |_|    |_|
"""


def port_available(host: str, port: int) -> bool:
    probe = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        probe.bind((host, port))
        return True
    except OSError:
        return False
    finally:
        probe.close()


def find_port(host: str, start: int, attempts: int = 24) -> int:
    for offset in range(attempts):
        candidate = start + offset
        if candidate > 65535:
            break
        if port_available(host, candidate):
            return candidate
    raise SystemExit("No free port found near %d. Pass --port with a free port." % start)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Frame Advantage — local AI coaching lab for Roblox Rivals and Minecraft.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("--port", type=int, default=int(os.environ.get("FRAMEADV_PORT", "7777")))
    parser.add_argument("--host", default=os.environ.get("FRAMEADV_HOST", "127.0.0.1"))
    parser.add_argument(
        "--data-dir",
        default=os.environ.get("FRAMEADV_DATA", os.path.join(ROOT, "data")),
        help="Where sessions, analyses and frames are stored (default: ./data).",
    )
    parser.add_argument("--no-open", action="store_true", help="Don't open a browser tab.")
    parser.add_argument("--debug", action="store_true", help="Log every API request to the diagnostics panel.")
    args = parser.parse_args()

    try:
        sys.stdout.reconfigure(line_buffering=True)
    except (AttributeError, ValueError):
        pass

    if sys.version_info < (3, 9):
        print("Frame Advantage needs Python 3.9 or newer (found %s)." % sys.version.split()[0])
        return 1

    ctx = Context(root=ROOT, data_dir=args.data_dir, debug=args.debug, bind_host=args.host)
    handler = make_handler(ctx)

    port = find_port(args.host, args.port)
    if port != args.port:
        print("  Port %d was busy — using %d instead." % (args.port, port))

    httpd = ThreadingHTTPServer((args.host, port), handler)
    httpd.daemon_threads = True

    url = "http://%s:%d" % (args.host, port)
    health = ctx.ollama.health()

    print(BANNER)
    print("  Local AI coaching lab · %s" % ctx.data_dir)
    print("  " + "-" * 74)
    print("  App       %s" % url)
    print("  Ollama    %s  %s" % (health["baseUrl"], "connected" if health["reachable"] else "OFFLINE — start `ollama serve`"))
    print("  Database  %s" % ctx.store.path)
    print("  Python    %s (no packages required)" % sys.version.split()[0])
    if args.host not in ("127.0.0.1", "localhost", "::1", "[::1]"):
        print("  LAN mode  No login — use only on a network you trust.")
    print("  " + "-" * 74)
    print("  Press Ctrl+C to stop.\n")

    if not args.no_open:
        threading.Timer(0.9, lambda: webbrowser.open(url)).start()

    try:
        httpd.serve_forever(poll_interval=0.35)
    except KeyboardInterrupt:
        print("\n  Stopping Frame Advantage…")
    finally:
        httpd.shutdown()
        httpd.server_close()
        ctx.close()
        time.sleep(0.05)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
