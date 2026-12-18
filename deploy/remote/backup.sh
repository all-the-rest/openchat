#!/usr/bin/env bash
#
# Backup and restore-check for the Hans-backed OpenChat stack (#9/#66), run as
# root on the host. One timestamped archive outside the stack holds the six
# sources a restore needs: .env (0600), hans-data (hans.json is secret-bearing:
# provider keys and MCP bearer tokens — archive it .env-grade, 0600), artifacts,
# workspace (with chats/), memory and accounts (the BFF-only account store with
# the admin digest and the principal-migration marker; resolved from the
# ${PROJECT}_accounts Docker volume). Inside: manifest.txt and checksums.sha256;
# beside it: <name>.sha256 and <name>.manifest.txt.
#
# The predecessor OpenCode config/state sources (opencode-config/, opencode-data)
# are gone from the active backup; they stay on the host only through the
# rollback window and are restored by the predecessor's own tooling.
#
# Safety: a missing, unreadable or symlinked source stops the run before
# anything is written; inner symlinks are archived as links; retention touches
# only this script's names and sidecars; no .env or hans.json value is read or
# printed; --dry-run writes nothing; --restore-check extracts into a temp dir
# and leaves live data alone. Live files that change mid-tar fail the run instead
# of leaving an archive whose checksums cannot hold.
#
# Usage: backup.sh [options] | backup.sh --restore-check [--archive FILE]
# Exit codes: 0 success, 1 backup or verification failure, 2 usage error.

set -euo pipefail

PROG=$(basename "$0")
STACK_DIR=/opt/stacks/openchat
OUT_DIR=/var/backups/openchat
PROJECT=openchat
ACCOUNTS_DIR=""
KEEP=14
DRY_RUN=0
RESTORE_CHECK=0
ARCHIVE_ARG=""
STAMP=""
PREFIX=openchat-backup
NAME_RE='^openchat-backup-[0-9]{8}T[0-9]{6}Z\.tar\.gz$'
HASH_CMD=()
STAT_CMD=()

usage() {
  cat <<'EOF'
Back up the Hans-backed OpenChat stack state, or verify the newest archive.
Usage:
  backup.sh [options]
  backup.sh --restore-check [--archive FILE]
  backup.sh --dry-run
Options:
  --stack-dir DIR     stack root (default: /opt/stacks/openchat)
  --out-dir DIR       archive destination outside the stack (default: /var/backups/openchat)
  --project NAME      compose project name (default: openchat)
  --accounts-dir DIR  account store source (default: the ${PROJECT}_accounts volume)
  --keep N            archives to keep, newest first (default: 14)
  --stamp TS          archive stamp, YYYYMMDDTHHMMSSZ (default: now)
  --restore-check     verify the newest archive in a temp dir; live data untouched
  --archive FILE      archive for --restore-check (default: newest)
  --dry-run           print every step ('would: …'); write nothing
  --help

The manifest lists paths, bytes and counts, never a value from .env or hans.json.
EOF
}

die() { printf '%s: %s\n' "$PROG" "$*" >&2; exit 1; }
usage_error() { printf '%s: %s\n' "$PROG" "$*" >&2; printf 'Try %s --help\n' "$PROG" >&2; exit 2; }
note() { printf '%s\n' "$*"; }
warn() { printf '%s: %s\n' "$PROG" "$*" >&2; }
plan() { printf 'would: %s\n' "$*"; }
require_value() { [ "$#" -ge 2 ] || usage_error "$1 needs a value"; }
require_absolute() {
  case "$2" in
    /*) ;;
    *) usage_error "$1 must be an absolute path: $2" ;;
  esac
  case "/$2/" in
    */../*) usage_error "$1 must not contain a '..' segment: $2" ;;
  esac
  case "$2" in
    *[[:cntrl:]]*) usage_error "$1 must not contain control characters" ;;
  esac
}
parse_args() {
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --stack-dir) require_value "$@"; STACK_DIR=$2; shift 2 ;;
      --out-dir) require_value "$@"; OUT_DIR=$2; shift 2 ;;
      --project) require_value "$@"; PROJECT=$2; shift 2 ;;
      --accounts-dir) require_value "$@"; ACCOUNTS_DIR=$2; shift 2 ;;
      --keep) require_value "$@"; KEEP=$2; shift 2 ;;
      --stamp) require_value "$@"; STAMP=$2; shift 2 ;;
      --archive) require_value "$@"; ARCHIVE_ARG=$2; shift 2 ;;
      --restore-check) RESTORE_CHECK=1; shift ;;
      --dry-run) DRY_RUN=1; shift ;;
      --help) usage; exit 0 ;;
      *) case "$1" in
           *=*) usage_error "KEY=VALUE arguments are refused; secrets live in the host .env" ;;
         esac
         usage_error "unknown argument: $1" ;;
    esac
  done
  require_absolute --stack-dir "$STACK_DIR"
  require_absolute --out-dir "$OUT_DIR"
  [ -z "$ACCOUNTS_DIR" ] || require_absolute --accounts-dir "$ACCOUNTS_DIR"
  case "$KEEP" in
    ""|*[!0-9]*) usage_error "--keep must be a positive integer: $KEEP" ;;
  esac
  [ "$KEEP" -ge 1 ] || usage_error "--keep must be at least 1: $KEEP"
  [ -z "$STAMP" ] || printf '%s\n' "$STAMP" | grep -Eq '^[0-9]{8}T[0-9]{6}Z$' ||
    usage_error "--stamp must look like YYYYMMDDTHHMMSSZ: $STAMP"
  if [ -n "$ARCHIVE_ARG" ]; then
    [ "$RESTORE_CHECK" -eq 1 ] || usage_error "--archive only applies to --restore-check"
    require_absolute --archive "$ARCHIVE_ARG"; fi
  [ "$RESTORE_CHECK" -eq 0 ] || [ "$DRY_RUN" -eq 0 ] ||
    usage_error "--dry-run and --restore-check are separate runs"
}
detect_tools() {
  HASH_CMD=(sha256sum)
  command -v sha256sum >/dev/null 2>&1 || HASH_CMD=(shasum -a 256)
  command -v "${HASH_CMD[0]}" >/dev/null 2>&1 || die "sha256sum or shasum is required"
  STAT_CMD=(stat -c %s)
  stat -c %s /dev/null >/dev/null 2>&1 || STAT_CMD=(stat -f %z)
}
file_bytes() { "${STAT_CMD[@]}" "$1"; }
tree_bytes() {
  find "$1" -type f -exec "${STAT_CMD[@]}" {} + 2>/dev/null |
    awk '{ total += $1 } END { print total + 0 }'
}
tree_files() { find "$1" -type f 2>/dev/null | wc -l | tr -d ' '; }
file_mode() {
  if stat -c %a "$1" >/dev/null 2>&1; then stat -c %a "$1"; else stat -f %Lp "$1"; fi
}
# kind is "file" or "dir"; a symlink source is refused, never followed.
require_source() {
  local path=$1 label=$2 kind=$3
  [ -e "$path" ] || die "missing $label: $path"
  [ -L "$path" ] && die "$label is a symlink; refusing to follow it: $path"
  if [ "$kind" = file ]; then
    { [ -f "$path" ] && [ -r "$path" ]; } || die "$label is not a readable file: $path"
  else
    [ -d "$path" ] || die "$label is not a directory: $path"
    { [ -r "$path" ] && [ -x "$path" ]; } || die "$label is not readable: $path (run as root on the host)"
  fi
}
resolve_stack() {
  [ -d "$STACK_DIR" ] || die "stack directory not found: $STACK_DIR"
  STACK_DIR=$(cd "$STACK_DIR" && pwd -P)
}

# The Hans disk is the secret-bearing source: hans.json carries provider keys
# and MCP bearer tokens. It must be mounted (marker inside the image) and its
# config must stay 0600; an unmounted image would archive an empty directory.
resolve_hans_disk() {
  local disk="$STACK_DIR/disks/hans-data"
  [ -f "$disk/.openchat-disk" ] ||
    die "the hans-data disk is not mounted (missing $disk/.openchat-disk); run 'systemctl start openchat-disks.service' or deploy/remote/mount-disks.sh before backing up"
  if [ -f "$disk/hans.json" ]; then
    local mode
    mode=$(file_mode "$disk/hans.json")
    [ "$mode" = 600 ] || warn "hans.json mode is $mode, expected 600"
  fi
  HANS_SOURCE=$disk
}

# The account store is a Docker named volume (BFF-only), not a host directory.
# It holds the admin digest and the migration marker, so it is durable state:
# resolve its mountpoint unless an operator or a test names one.
resolve_accounts_source() {
  local volume="${PROJECT}_accounts"
  if [ -n "$ACCOUNTS_DIR" ]; then ACCOUNTS_SOURCE=$ACCOUNTS_DIR; return 0; fi
  command -v docker >/dev/null 2>&1 ||
    die "docker is required to locate the $volume volume; pass --accounts-dir"
  ACCOUNTS_SOURCE=$(docker volume inspect "$volume" --format '{{ .Mountpoint }}' 2>/dev/null) ||
    die "cannot inspect the $volume volume; start the stack once or pass --accounts-dir"
  [ -n "$ACCOUNTS_SOURCE" ] ||
    die "the $volume volume has no mountpoint; pass --accounts-dir"
}

canonical_path() {
  local path=$1 parent=${1%/*}
  if [ -d "$path" ]; then ( cd "$path" && pwd -P ); return 0; fi
  [ -n "$parent" ] || parent=/
  [ -n "${path##*/}" ] || path=$path/.
  printf '%s/%s\n' "$(canonical_path "$parent")" "${path##*/}"
}

check_out_dir() {
  local out_real stack_real
  out_real=$(canonical_path "$OUT_DIR")
  stack_real=$(canonical_path "$STACK_DIR")
  [ "$out_real" != "$stack_real" ] ||
    usage_error "--out-dir must be outside the stack: $OUT_DIR"
  case "$out_real/" in
    "$stack_real"/*) usage_error "--out-dir must be outside the stack: $OUT_DIR" ;;
  esac
}

archive_names() {
  local path name
  [ -d "$OUT_DIR" ] || return 0
  for path in "$OUT_DIR"/*; do
    [ -f "$path" ] || continue
    name=${path##*/}
    printf '%s\n' "$name" | grep -Eq "$NAME_RE" || continue
    printf '%s\n' "$name"
  done | LC_ALL=C sort
}

write_sidecars() {
  local archive=$1 digest
  digest=$("${HASH_CMD[@]}" "$archive" | awk '{ print $1 }')
  printf '%s  %s\n' "$digest" "${archive##*/}" > "$archive.sha256"
  chmod 600 "$archive.sha256"
  cp "$MANIFEST_TMP" "$archive.manifest.txt"
  chmod 600 "$archive.manifest.txt"
}

prune_archives() {
  local names count excess removed=0 name
  names=$(archive_names)
  [ -n "$names" ] || { note "retention: no archives in $OUT_DIR yet"; return 0; }
  count=$(printf '%s\n' "$names" | wc -l | tr -d ' ')
  [ "$count" -gt "$KEEP" ] || { note "retention: $count archive(s), nothing to remove (keep $KEEP)"; return 0; }
  excess=$((count - KEEP))
  [ "$DRY_RUN" -eq 0 ] || { plan "keep the newest $KEEP archive(s), remove $excess older matching $PREFIX-*"; return 0; }
  for name in $names; do
    [ "$removed" -lt "$excess" ] || break
    printf '%s\n' "$name" | grep -Eq "$NAME_RE" || continue
    rm -f -- "$OUT_DIR/$name" "$OUT_DIR/$name.sha256" "$OUT_DIR/$name.manifest.txt"
    removed=$((removed + 1))
  done
  note "retention: removed $removed archive(s), kept the newest $KEEP"
}

# A backup that fills the disk is an outage: refuse below payload + 5%.
require_space() {
  local need_kb probe avail_kb
  need_kb=$(($1 / 1024 + $1 / 20480 + 1))
  probe=$OUT_DIR
  while [ ! -d "$probe" ]; do probe=$(dirname "$probe"); done
  avail_kb=$(df -P -k "$probe" 2>/dev/null | awk 'NR == 2 { print $4 }')
  case "$avail_kb" in ""|*[!0-9]*) die "cannot read free space for $probe" ;; esac
  [ "$avail_kb" -ge "$need_kb" ] ||
    die "not enough free space in $probe: ${avail_kb} KiB available, ${need_kb} KiB needed (retention keeps older archives too)"
  note "space: ${avail_kb} KiB free in $probe, archive needs about ${need_kb} KiB"
}

create_backup() {
  local stamp archive_name archive_path tmp_archive stage checksum_lines mode
  local env_bytes hans_bytes hans_files
  local artifacts_bytes artifacts_files workspace_bytes workspace_files total
  local memory_bytes memory_files accounts_bytes accounts_files

  resolve_stack
  check_out_dir
  require_source "$STACK_DIR/.env" "host-only .env" file
  mode=$(file_mode "$STACK_DIR/.env")
  [ "$mode" = 600 ] || warn ".env mode is $mode, expected 600"
  resolve_hans_disk
  require_source "$HANS_SOURCE" "Hans state disk" dir
  resolve_accounts_source
  require_source "$ACCOUNTS_SOURCE" "account store volume" dir
  require_source "$STACK_DIR/disks/artifacts" "artifact store" dir
  require_source "$STACK_DIR/disks/workspace" "workspace and chat files" dir
  require_source "$STACK_DIR/disks/memory" "memory store" dir

  env_bytes=$(file_bytes "$STACK_DIR/.env")
  hans_bytes=$(tree_bytes "$HANS_SOURCE")
  hans_files=$(tree_files "$HANS_SOURCE")
  artifacts_bytes=$(tree_bytes "$STACK_DIR/disks/artifacts")
  artifacts_files=$(tree_files "$STACK_DIR/disks/artifacts")
  workspace_bytes=$(tree_bytes "$STACK_DIR/disks/workspace")
  workspace_files=$(tree_files "$STACK_DIR/disks/workspace")
  memory_bytes=$(tree_bytes "$STACK_DIR/disks/memory")
  memory_files=$(tree_files "$STACK_DIR/disks/memory")
  accounts_bytes=$(tree_bytes "$ACCOUNTS_SOURCE")
  accounts_files=$(tree_files "$ACCOUNTS_SOURCE")
  total=$((env_bytes + hans_bytes + artifacts_bytes + workspace_bytes + memory_bytes + accounts_bytes))

  stamp=${STAMP:-$(date -u +%Y%m%dT%H%M%SZ)}
  archive_name="$PREFIX-$stamp.tar.gz"
  archive_path="$OUT_DIR/$archive_name"

  if [ "$DRY_RUN" -eq 1 ]; then
    plan "create $OUT_DIR (mode 0700)"
    plan "write $archive_path (mode 0600)"
    plan "include .env ($env_bytes bytes, mode 600) from $STACK_DIR/.env"
    plan "include hans-data ($hans_files files, $hans_bytes bytes, .env-grade 0600) from $HANS_SOURCE"
    plan "include artifacts ($artifacts_files files, $artifacts_bytes bytes) from $STACK_DIR/disks/artifacts"
    plan "include workspace ($workspace_files files, $workspace_bytes bytes) from $STACK_DIR/disks/workspace"
    plan "include memory ($memory_files files, $memory_bytes bytes) from $STACK_DIR/disks/memory"
    plan "include accounts ($accounts_files files, $accounts_bytes bytes) from $ACCOUNTS_SOURCE"
    plan "require about $((total / 1024 + total / 20480 + 1)) KiB free in $OUT_DIR"
    plan "write manifest.txt and checksums.sha256 into the archive and beside it"
    prune_archives
    note "dry run: nothing was written, copied, hashed or removed"
    return 0
  fi

  require_space "$total"
  install -d -m 700 "$OUT_DIR"
  stage=$(mktemp -d "${TMPDIR:-/tmp}/openchat-backup.XXXXXX")
  MANIFEST_TMP="$stage/manifest.txt"
  # shellcheck disable=SC2064 # the path is fixed here on purpose
  trap "rm -rf '$stage'" EXIT
  # The account volume is outside the stack tree, so stage it under its
  # archive name. The store writes atomically (temp + rename), so a copy is
  # either the old or the new file, never a torn one.
  install -d -m 700 "$stage/accounts"
  cp -a "$ACCOUNTS_SOURCE/." "$stage/accounts/"

  manifest_row() { printf '%-10s %-16s %14s %8s  %s\n' "$1" "$2" "$3" "$4" "$5"; }
  {
    printf 'openchat backup\ncreated: %s\nhost: %s\nstack: %s\narchive: %s\nformat: 2\n\n' \
      "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(hostname 2>/dev/null || printf unknown)" \
      "$STACK_DIR" "$archive_name"
    printf 'No value from .env or hans.json is copied into this manifest; it lists\npaths, sizes and counts only. hans-data and .env are secret-bearing: keep the\narchive at mode 0600 and restore it into a 0600 tree.\n\n'
    manifest_row kind path bytes files source
    manifest_row file .env "$env_bytes" 1 "$STACK_DIR/.env (mode $(file_mode "$STACK_DIR/.env"))"
    manifest_row volume hans-data "$hans_bytes" "$hans_files" "$HANS_SOURCE (0600)"
    manifest_row dir artifacts "$artifacts_bytes" "$artifacts_files" "$STACK_DIR/disks/artifacts"
    manifest_row dir workspace "$workspace_bytes" "$workspace_files" "$STACK_DIR/disks/workspace"
    manifest_row dir memory "$memory_bytes" "$memory_files" "$STACK_DIR/disks/memory"
    manifest_row volume accounts "$accounts_bytes" "$accounts_files" "$ACCOUNTS_SOURCE"
  } > "$MANIFEST_TMP"

  {
    ( cd "$STACK_DIR" && find .env -type f -print0 |
        LC_ALL=C sort -z | xargs -0 -r "${HASH_CMD[@]}" )
    ( cd "$STACK_DIR/disks" && find hans-data artifacts workspace memory -type f -print0 |
        LC_ALL=C sort -z | xargs -0 -r "${HASH_CMD[@]}" )
    ( cd "$stage" && find accounts -type f -print0 |
        LC_ALL=C sort -z | xargs -0 -r "${HASH_CMD[@]}" )
  } > "$stage/checksums.sha256"
  checksum_lines=$(grep -c . "$stage/checksums.sha256" || true)

  tmp_archive="$OUT_DIR/.$archive_name.part"
  if ! tar -czf "$tmp_archive" \
      -C "$stage" manifest.txt checksums.sha256 accounts \
      -C "$STACK_DIR" .env \
      -C "$STACK_DIR/disks" hans-data artifacts workspace memory; then
    rm -f "$tmp_archive"
    die "tar failed while reading the stack (live writes?); no archive was kept. Use a quiet window."
  fi
  if ! tar -tzf "$tmp_archive" >/dev/null 2>&1; then
    rm -f "$tmp_archive"
    die "the new archive does not list; no archive was kept"
  fi
  chmod 600 "$tmp_archive"
  mv -f "$tmp_archive" "$archive_path"
  write_sidecars "$archive_path"
  note "backup: $archive_path ($(file_bytes "$archive_path") bytes, $checksum_lines checksums)"
  note "sources: .env, hans-data (.env-grade 0600), artifacts, workspace, memory, accounts"
  prune_archives
}

# Refuse absolute paths, '..' segments and unexpected top-level entries before
# extraction, so a tampered archive cannot write outside the temp directory.
archive_is_safe() {
  local listing
  listing=$(tar -tzf "$1" 2>/dev/null) || return 1
  printf '%s\n' "$listing" | grep -Eq '(^/|(^|/)\.\.(/|$))' && return 1
  if printf '%s\n' "$listing" | cut -d/ -f1 | grep -Evq '^(manifest\.txt|checksums\.sha256|\.env|hans-data|artifacts|workspace|memory|accounts)$'; then
    return 1
  fi
  return 0
}

restore_check() {
  local archive tmp verified
  resolve_stack
  if [ -n "$ARCHIVE_ARG" ]; then
    archive=$ARCHIVE_ARG
  else
    archive=$(archive_names | tail -n 1)
    [ -n "$archive" ] || die "no $PREFIX-*.tar.gz archive in $OUT_DIR"
    archive="$OUT_DIR/$archive"
  fi
  { [ -f "$archive" ] && [ -r "$archive" ]; } || die "archive not found or not readable: $archive"
  if [ -f "$archive.sha256" ]; then
    ( cd "${archive%/*}" && "${HASH_CMD[@]}" -c "${archive##*/}.sha256" >/dev/null ) ||
      die "archive digest does not match ${archive##*/}.sha256"
    note "restore-check: archive digest matches ${archive##*/}.sha256"
  else
    warn "no ${archive##*/}.sha256; verifying the payload checksums only"
  fi
  archive_is_safe "$archive" ||
    die "archive contains an absolute path, a '..' segment or an unexpected top-level entry"

  tmp=$(mktemp -d "${TMPDIR:-/tmp}/openchat-restore-check.XXXXXX")
  # shellcheck disable=SC2064
  trap "rm -rf '$tmp'" EXIT
  tar -xzf "$archive" -C "$tmp" || die "extraction failed: $archive"
  [ -f "$tmp/manifest.txt" ] || die "archive has no manifest.txt"
  [ -f "$tmp/checksums.sha256" ] || die "archive has no checksums.sha256"
  if ! ( cd "$tmp" && "${HASH_CMD[@]}" -c checksums.sha256 >/dev/null 2>"$tmp/verify.log" ); then
    printf '%s: checksum verification failed in %s\n' "$PROG" "${archive##*/}" >&2
    grep -E 'FAILED|No such file' "$tmp/verify.log" 2>/dev/null >&2 || true
    exit 1
  fi
  verified=$(grep -c . "$tmp/checksums.sha256" || true)
  note "restore-check: ${archive##*/} -> $verified file(s) verified in $tmp"
  note "restore-check: sources in manifest:"
  sed -n '/^kind /,$p' "$tmp/manifest.txt" | sed 's/^/  /'
  note "restore-check: live data was not touched"
}

main() {
  parse_args "$@"
  detect_tools
  if [ "$RESTORE_CHECK" -eq 1 ]; then restore_check; return 0; fi
  create_backup
}

main "$@"
