"""api.main reads WALLET_DIR once, when the first test file imports it, and
the tests write and delete wallet files, sessions and the vault ledger. So it
is set here, before any test file loads, to a fresh folder: never to a
WALLET_DIR from the shell."""
import os
import tempfile

os.environ["WALLET_DIR"] = tempfile.mkdtemp(prefix="zaim-test-")
