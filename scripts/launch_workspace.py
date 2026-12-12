"""Local-only static server for Samawat research workspace."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit, unquote
import argparse
import webbrowser
import threading

ROOT=Path(__file__).resolve().parents[1]
PAGES={"workspace.html","index.html","research.html","intelligence.html","broker.html","replay.html","risk.html"}
class Handler(SimpleHTTPRequestHandler):
    def __init__(self,*args,**kwargs):
        super().__init__(*args,directory=str(ROOT),**kwargs)
    def permitted(self):
        name=unquote(urlsplit(self.path).path)
        if name=="/":
            self.path="/workspace.html"
            return True
        parts=name.lstrip("/").split("/")
        if any(p in {"",".",".."} or p.startswith(".") or "\\" in p for p in parts):return False
        target=ROOT.joinpath(*parts)
        if not target.resolve().is_relative_to(ROOT.resolve()) or not target.is_file():return False
        if len(parts)==1:return parts[0] in PAGES
        return len(parts)==2 and ((parts[0]=="src" and target.suffix in {".js",".css"}) or (parts[0]=="data" and target.suffix==".json") or (parts[0]=="docs" and target.suffix==".md"))
    def do_GET(self):
        if not self.permitted():self.send_error(404);return
        super().do_GET()
    def do_HEAD(self):
        if not self.permitted():self.send_error(404);return
        super().do_HEAD()
    def end_headers(self):
        self.send_header("Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Referrer-Policy","no-referrer")
        self.send_header("Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'")
        super().end_headers()
def main():
    p=argparse.ArgumentParser();p.add_argument("--port",type=int,default=8000);p.add_argument("--no-browser",action="store_true");a=p.parse_args()
    if not 1024<=a.port<=65535:p.error("Use port 1024–65535")
    with ThreadingHTTPServer(("127.0.0.1",a.port),Handler) as server:
        url=f"http://127.0.0.1:{a.port}/workspace.html"
        print("Samawat research workspace:",url,"\nKeep this window open. Ctrl+C stops the local server.",flush=True)
        if not a.no_browser:threading.Timer(.2,lambda:webbrowser.open(url)).start()
        try:server.serve_forever()
        except KeyboardInterrupt:pass
if __name__=="__main__":main()
