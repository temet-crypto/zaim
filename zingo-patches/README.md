# zingo-cli patches

ZAIM runs a patched zingo-cli. The patch is small and applies to the tag named
in its filename. Production runs `zingolib_v8.0.0.patch` since 2026-11-21:
v6 could not parse NU7 transactions (branch id `0x77190ad9`, live on mainnet
2026-11-06 at block 3,543,405), so sync stopped at the first NU7 block.

`zingolib_v8.0.0.patch`:

- `ZINGO_OVK_DISCARD=1` writes no outgoing viewing key (opt-in; default keeps
  `OvkPolicy::Sender` so a user still sees their own sent history).
- `balance` and `value_transfers` print JSON, like `messages` already does.
  Upstream prints a human format for these two. ZAIM's API and the AI relay
  both parse it, framed or not (offline one-shot reads too).
- `ZINGO_FRAMED=1` ends every interactive reply with a frame line on stdout
  (`\x1eZINGO-END ok|err`) and moves errors to stdout ahead of it. This is the
  protocol `api/zingo_session.py` speaks.

The v6 patch's `ZINGO_DESTINATIONS` is gone: v8 removed the destination draw,
so every send goes to the session's own `--server` (testnet included).
v8 also syncs continuously, so `sync poll` keeps saying "not complete" past
the tip; the API treats a 100% `sync status` as caught up.
`zingolib_v6.0.0.patch` is kept for rollback only.

Build (linux/amd64, what production runs):

    git clone --branch zingolib_v8.0.0 https://github.com/zingolabs/zingolib.git
    cd zingolib && git apply ../zingo-patches/zingolib_v8.0.0.patch && cp ../zingo-patches/Dockerfile.build .
    docker build --platform linux/amd64 -f Dockerfile.build -t zingo-v8-build .
    id=$(docker create zingo-v8-build) && docker cp $id:/out/zingo-cli . && docker cp $id:/out/nym-proxy . && docker rm $id

Dockerfile.build builds both zingo-cli and nym-proxy (v8 keeps them in one
workspace). It uses BuildKit cache mounts, so a rebuild after a patch change
takes minutes, not a full compile.
