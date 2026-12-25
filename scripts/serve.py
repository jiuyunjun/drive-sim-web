"""Start the static site, falling back when Windows reserves the preferred port."""

import argparse
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import webbrowser


class SiteServer(ThreadingHTTPServer):
    # The page requests many modules at once; the default queue of 5 refuses some of them.
    request_queue_size = 128


def create_server(port=8000):
    public = Path(__file__).resolve().parent.parent / "public"
    handler = partial(SimpleHTTPRequestHandler, directory=str(public))
    try:
        return SiteServer(("", port), handler)
    except OSError as error:
        # Only retry port access/conflict failures, not unrelated startup errors.
        if error.errno not in (13, 48, 98, 10013, 10048) and getattr(error, "winerror", None) not in (10013, 10048):
            raise
        return SiteServer(("", 0), handler)


def main():
    # Redirected output may use a legacy code page that cannot print the Chinese hint.
    sys.stdout.reconfigure(errors="replace")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    with create_server(args.port) as server:
        url = f"http://localhost:{server.server_port}/"
        print(f"URL: {url}", flush=True)
        print("Stop / 停止: Ctrl+C", flush=True)
        if not args.no_browser:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
