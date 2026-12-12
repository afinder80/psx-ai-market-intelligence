import sys
import threading
import unittest
import urllib.request
import urllib.error
from pathlib import Path
from http.server import ThreadingHTTPServer
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"scripts"))
from launch_workspace import Handler
class LauncherTests(unittest.TestCase):
    def test_local_server_routes_and_private_paths(self):
        with ThreadingHTTPServer(("127.0.0.1",0),Handler) as s:
            t=threading.Thread(target=s.serve_forever,daemon=True);t.start()
            base="http://127.0.0.1:"+str(s.server_port)
            try:
                for route in ["/","/workspace.html","/risk.html","/src/workspace-engine.js","/data/market.json","/docs/phase7-readiness.md"]:
                    with urllib.request.urlopen(base+route,timeout=5) as r:
                        self.assertEqual(r.status,200)
                        self.assertEqual(r.headers["Cache-Control"],"no-store")
                for route in ["/.git/config","/README.md","/scripts/ibkr_readonly.py","/src/","/src/%2e%2e/README.md"]:
                    with self.assertRaises(urllib.error.HTTPError) as e:urllib.request.urlopen(base+route,timeout=5)
                    self.assertEqual(e.exception.code,404)
            finally:s.shutdown();t.join()
if __name__=="__main__":unittest.main()
