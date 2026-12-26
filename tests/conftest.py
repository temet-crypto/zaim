"""api.main reads WALLET_DIR once, when the first test file imports it, and
the tests write and delete wallet files, sessions and the vault ledger. So it
is set here, before any test file loads, to a fresh folder that goes away when
the run ends: never to a WALLET_DIR from the shell."""
import atexit
import os
import shutil
import tempfile

_dir = tempfile.mkdtemp(prefix="zaim-test-")
os.environ["WALLET_DIR"] = _dir
atexit.register(shutil.rmtree, _dir, True)
