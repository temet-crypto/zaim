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

## v9 (built and tested, not in production yet)

NU8 went live on mainnet on 2026-12-17 at block 3,685,000 (branch id
`0x42E13092`). v8 stops at the first NU8 block ("invalid consensus branch id
0x42e13092"), so neither the wallet nor the AI relay can sync or send on v8.
`zingolib_v9.0.0-rc.0.patch` carries the same three changes to the v9 layout
(`bin/cli` and `crates/zingolib`). Tested: the same JSON shapes as v8 (plus an
additive `op_return_data`), a fresh mainnet scan past block 3,685,000, and a
testnet send.

Since NU8 the Sapling pool takes no new money: a `zs1` address can be paid only
from Sapling funds. The API now hands out Orchard addresses and says so plainly
when someone tries to pay a `zs1` one.

Known gap in the release candidate: zingolib PR #3383 (rebuild migration parts
for the branch in force) is still open, so Ironwood migration parts signed
before NU8 can be refused.

Build:

    git clone --branch zingolib_v9.0.0-rc.0 https://github.com/zingolabs/zingolib.git
    cd zingolib && git apply ../zingo-patches/zingolib_v9.0.0-rc.0.patch && cp ../zingo-patches/Dockerfile.v9.build .
    docker build --platform linux/amd64 -f Dockerfile.v9.build -t zingo-v9-build .
    id=$(docker create zingo-v9-build) && docker cp $id:/out/zingo-cli . && docker cp $id:/out/nym-proxy . && docker rm $id
