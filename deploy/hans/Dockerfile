# syntax=docker/dockerfile:1.7
#
# Derived Hans deployment image (issue #97): the pinned Hans release plus
# python3 and a curated document toolset for the *sandboxed* agent shell.
# Python never becomes an MCP server here: no stdio entry exists in
# hans.json, and the sandbox (Landlock/seccomp, per-user UID, network off
# unless the owner overrides) is its only execution path.
#
# Why a derived image: the published Hans image ships no python3, and its
# sandbox clears the environment and fixes PATH. /opt is readable but off
# PATH, so everything the sandbox must find lives in /usr/local/bin or the
# system dist-packages.
#
# Build from the repository root (compose.hans.yaml does this for `hans`):
#   docker build -f deploy/hans/Dockerfile -t openchat-hans .
#
# Pinned inputs: the Hans base below (the same pin as compose.hans.yaml, kept
# in sync with docs/37, docs/38 and both env templates by
# apps/server/test/hans-image.test.ts) and deploy/hans/requirements.lock, the
# full pip closure installed with `--no-deps`. constraints.txt is the direct
# intent ledger. Bump them deliberately and regenerate the lock (see its
# header).
#
# Accepted gaps, deliberate for now: apt packages (python3/pip and their
# Debian dependencies) are not pinned, and the base image is a tag, not a
# digest.

ARG HANS_BASE_IMAGE=ghcr.io/all-the-rest/hans:0.21.0-backend@sha256:097ba6b22451e4c65ca85c465ea501be5fb70fdfabc13763fbd4c3938ee6232b
FROM ${HANS_BASE_IMAGE}

# python3 + pip from the base image's own Debian release (bookworm), and
# nothing else. `--break-system-packages` is deliberate: this image is
# disposable, and a virtualenv under /opt would be importable but off the
# sandbox PATH, so `python3 -c "import docx"` would not see it. The lock is
# installed with `--no-deps`, so it must be the complete closure; pip puts the
# packages into /usr/local/lib/python3.11/dist-packages (already on Debian's
# default sys.path) and the console scripts into /usr/local/bin (first on
# PATH).
COPY deploy/hans/requirements.lock /tmp/requirements.lock
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-pip \
 && rm -rf /var/lib/apt/lists/* \
 # --ignore-requires-python: soupsieve 4.1.5 is pure Python but declares
 # >=3.11.5, while this base is bookworm's 3.11.2. It is the only fixed release
 # line for the DoS advisories; the smoke test covers beautifulsoup4.
 && python3 -m pip install --no-cache-dir --break-system-packages --no-deps \
      --require-hashes --ignore-requires-python -r /tmp/requirements.lock \
 && rm -f /tmp/requirements.lock \
 # The sandbox PATH starts at /usr/local/sbin:/usr/local/bin; this symlink
 # keeps `python3` resolvable there even if a future PATH drops /usr/bin.
 && ln -sf /usr/bin/python3 /usr/local/bin/python3

# No ENV, no secrets, no ports, no USER/ENTRYPOINT/CMD/HEALTHCHECK change: the
# runtime contract is inherited from the pinned Hans base, and the compose
# overlay owns configuration. The supervisor must stay root to hand sandbox
# commands their per-user UIDs.
