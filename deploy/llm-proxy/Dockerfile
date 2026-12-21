# syntax=docker/dockerfile:1.7
#
# LLM egress proxy for the Hans backend (#206). Hans' streaming client allows
# the provider only 200 ms to send response headers, so the proxy answers at
# once and streams the upstream body (deploy/llm-proxy/proxy.py has the why).
# Standard library only: no package install, nothing to lock.
#
# Build from the repository root (compose.hans.yaml does this for `llm-proxy`):
#   docker build -f deploy/llm-proxy/Dockerfile -t openchat-llm-proxy .

ARG PYTHON_IMAGE=python:3.12-alpine@sha256:3ed2b2d6f92e4b4fce1ae0ea0e6759f05799626387ec288962e947565ab7d3dc
FROM ${PYTHON_IMAGE}

# Unprivileged runtime: the proxy needs no capabilities, no home and no
# writable filesystem (compose mounts a small /tmp tmpfs).
RUN adduser -D -H -u 10001 proxy
USER 10001:10001
WORKDIR /app
COPY --chown=10001:10001 deploy/llm-proxy/proxy.py /app/proxy.py

EXPOSE 8899
ENTRYPOINT ["python3", "/app/proxy.py"]
