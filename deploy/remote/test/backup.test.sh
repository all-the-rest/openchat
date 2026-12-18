#!/usr/bin/env bash
#
# Behaviour of deploy/remote/backup.sh against a temporary Hans stack:
# dry-run writes nothing, the archive holds the six sources (including the
# BFF-only account volume), the Hans disk is
# .env-grade (0600, no secret value in the manifest), checksums are verified (and
# a mismatch is caught), retention keeps N and only deletes its own files,
# symlinks are not followed, and restore-check leaves live data alone.

set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

ok() { printf 'ok - %s\n' "$*"; }

test_dry_run_writes_nothing() {
  local root; root=$(new_dir)
  make_stack "$root"
  run_capture backup_in "$root" --dry-run
  [ "$RUN_STATUS" -eq 0 ] || fail "dry run exited $RUN_STATUS: $OUTPUT"
  assert_contains "$OUTPUT" "would: write $root/out/openchat-backup-" "dry run"
  assert_contains "$OUTPUT" "would: include hans-data" "dry run"
  assert_contains "$OUTPUT" "would: include workspace" "dry run"
  assert_contains "$OUTPUT" "would: include memory" "dry run"
  assert_contains "$OUTPUT" "would: include accounts" "dry run"
  assert_missing "$root/out"
  ok "dry run prints the plan and creates nothing"
}

test_archive_contents_and_manifest() {
  local root archive listing manifest stack_real before after; root=$(new_dir)
  make_stack "$root"
  run_capture backup_in "$root" --stamp 20261118T120000Z
  [ "$RUN_STATUS" -eq 0 ] || fail "backup exited $RUN_STATUS: $OUTPUT"
  archive="$root/out/openchat-backup-20261118T120000Z.tar.gz"
  assert_file "$archive"
  assert_file "$archive.sha256"
  assert_file "$archive.manifest.txt"
  assert_eq "$(sha256_of "$archive")" "$(awk '{ print $1 }' "$archive.sha256")" "archive digest"

  listing=$(tar -tzf "$archive")
  for entry in manifest.txt checksums.sha256 .env hans-data/hans.json \
      artifacts/doc.md workspace/chats/message.txt memory/facts.jsonl \
      accounts/accounts.json accounts/principal-migration.json; do
    assert_contains "$listing" "$entry" "archive listing"
  done
  assert_not_contains "$listing" "opencode-config" "archive listing"
  assert_not_contains "$listing" "opencode-data" "archive listing"

  # .env and hans.json keep mode 0600 inside the archive; the archive and its
  # sidecars are 0600 too (hans-data is .env-grade).
  tar -tvzf "$archive" | grep -Eq '^-rw------- .* \.env$' ||
    fail ".env is not 0600 inside the archive"
  tar -tvzf "$archive" | grep -Eq '^-rw------- .* hans-data/hans.json$' ||
    fail "hans.json is not 0600 inside the archive"
  for path in "$archive" "$archive.sha256" "$archive.manifest.txt"; do
    [ "$(file_mode "$path")" = "600" ] || fail "$path is not 0600"
  done

  # The manifest names source, bytes and count per entry, but no secret value.
  manifest=$(cat "$archive.manifest.txt")
  assert_contains "$manifest" "kind" "manifest"
  assert_contains "$manifest" "hans-data" "manifest"
  assert_contains "$manifest" "workspace" "manifest"
  assert_contains "$manifest" "accounts" "manifest"
  stack_real=$(cd "$root/stack" && pwd -P)
  assert_contains "$manifest" "$stack_real/.env (mode 600)" "manifest"
  assert_not_contains "$manifest" "SENTINEL_SECRET_VALUE" "manifest"
  assert_not_contains "$manifest" "SENTINEL_HANS_SECRET" "manifest"
  assert_not_contains "$OUTPUT" "SENTINEL_SECRET_VALUE" "backup output"
  assert_not_contains "$OUTPUT" "SENTINEL_HANS_SECRET" "backup output"

  before=$(cd "$root/stack" && find . -type f -exec cksum {} + | LC_ALL=C sort)
  run_capture bash "$BACKUP" --stack-dir "$root/stack" --out-dir "$root/out" --restore-check
  [ "$RUN_STATUS" -eq 0 ] || fail "restore-check exited $RUN_STATUS: $OUTPUT"
  assert_contains "$OUTPUT" "archive digest matches" "restore-check"
  assert_contains "$OUTPUT" "file(s) verified" "restore-check"
  assert_contains "$OUTPUT" "live data was not touched" "restore-check"
  assert_not_contains "$OUTPUT" "SENTINEL_HANS_SECRET" "restore-check output"
  after=$(cd "$root/stack" && find . -type f -exec cksum {} + | LC_ALL=C sort)
  assert_eq "$after" "$before" "stack tree after restore-check"
  ok "archive holds the six sources, 0600 secrets, a secret-free manifest; restore-check verifies it untouched"
}

test_checksum_mismatch_is_detected() {
  local root archive tampered stage name; root=$(new_dir)
  make_stack "$root"
  run_capture backup_in "$root" --stamp 20261118T120000Z
  archive="$root/out/openchat-backup-20261118T120000Z.tar.gz"
  stage="$root/stage"
  mkdir -p "$stage"
  tar -xzf "$archive" -C "$stage"

  # Replace the first payload digest with a bogus 64-zero digest and repack.
  awk 'NR == 1 { print "0000000000000000000000000000000000000000000000000000000000000000  .env"; next } { print }' \
    "$stage/checksums.sha256" > "$stage/checksums.tmp"
  mv "$stage/checksums.tmp" "$stage/checksums.sha256"
  name=openchat-backup-20261118T120001Z.tar.gz
  tar -czf "$root/out/$name" -C "$stage" .env hans-data artifacts workspace manifest.txt checksums.sha256

  run_capture bash "$BACKUP" --stack-dir "$root/stack" --out-dir "$root/out" \
    --archive "$root/out/$name" --restore-check
  [ "$RUN_STATUS" -ne 0 ] || fail "restore-check accepted a wrong checksum: $OUTPUT"
  assert_contains "$OUTPUT" "checksum verification failed" "restore-check"
  ok "a wrong payload checksum fails restore-check"
}

test_retention_keeps_n_and_spares_foreign_files() {
  local root count names decoy; root=$(new_dir)
  make_stack "$root"
  for stamp in 20261118T120001Z 20261118T120002Z 20261118T120003Z; do
    run_capture backup_in "$root" --stamp "$stamp" --keep 2
    [ "$RUN_STATUS" -eq 0 ] || fail "backup at $stamp exited $RUN_STATUS: $OUTPUT"
  done
  decoy="$root/out/openchat-backup-latest.tar.gz"
  printf 'not mine\n' > "$decoy"
  printf 'also not mine\n' > "$root/out/notes.txt"

  run_capture backup_in "$root" --stamp 20261118T120004Z --keep 2
  [ "$RUN_STATUS" -eq 0 ] || fail "retention run exited $RUN_STATUS: $OUTPUT"
  names=$(for path in "$root/out"/openchat-backup-*.tar.gz; do
    [ -f "$path" ] && printf '%s\n' "${path##*/}"
  done | grep -E '^openchat-backup-[0-9]{8}T[0-9]{6}Z\.tar\.gz$' | LC_ALL=C sort)
  count=$(printf '%s\n' "$names" | wc -l | tr -d ' ')
  assert_eq "$count" "2" "archives kept"
  assert_contains "$names" "20261118T120004Z" "kept archives"
  assert_contains "$names" "20261118T120003Z" "kept archives"
  assert_file "$decoy"
  assert_file "$root/out/notes.txt"
  assert_missing "$root/out/openchat-backup-20261118T120002Z.tar.gz"
  assert_missing "$root/out/openchat-backup-20261118T120002Z.tar.gz.sha256"
  ok "retention keeps 2, removes older sidecars and spares foreign files"
}

test_resolves_the_accounts_volume() {
  local root bin log archive listing; root=$(new_dir)
  make_stack "$root"
  bin="$root/bin"
  log="$root/docker.log"
  : > "$log"
  stub_bin "$bin" docker '
printf "docker %s\n" "$*" >> "$FAKE_LOG"
if [ "$1" = volume ] && [ "$2" = inspect ]; then
  printf "%s\n" "$FAKE_MOUNTPOINT"
  exit 0
fi
exit 1
'
  run_capture env PATH="$bin:$PATH" FAKE_LOG="$log" \
    FAKE_MOUNTPOINT="$root/stack/accounts" \
    bash "$BACKUP" --stack-dir "$root/stack" --out-dir "$root/out" --stamp 20261118T120000Z
  [ "$RUN_STATUS" -eq 0 ] ||
    fail "backup without --accounts-dir exited $RUN_STATUS: $OUTPUT"
  assert_contains "$(cat "$log")" "volume inspect openchat_accounts" "docker log"
  archive="$root/out/openchat-backup-20261118T120000Z.tar.gz"
  listing=$(tar -tzf "$archive")
  assert_contains "$listing" "accounts/accounts.json" "archive listing"
  ok "the accounts volume is resolved by name when no directory is given"
}

test_refuses_missing_or_symlinked_source() {
  local root outside; root=$(new_dir)
  make_stack "$root"
  rm -rf "$root/stack/disks/artifacts"
  run_capture backup_in "$root"
  [ "$RUN_STATUS" -ne 0 ] || fail "backup without an artifact store succeeded"
  assert_contains "$OUTPUT" "missing artifact store" "backup failure"
  assert_missing "$root/out"

  make_stack "$root/no-memory"
  rm -rf "$root/no-memory/stack/disks/memory"
  run_capture backup_in "$root/no-memory"
  [ "$RUN_STATUS" -ne 0 ] || fail "backup without a memory store succeeded"
  assert_contains "$OUTPUT" "missing memory store" "backup failure"
  assert_missing "$root/no-memory/out"

  make_stack "$root/repair"
  outside=$(new_dir)
  mkdir -p "$outside/artifacts"
  printf 'outside\n' > "$outside/artifacts/leak.md"
  rm -rf "$root/repair/stack/disks/artifacts"
  ln -s "$outside/artifacts" "$root/repair/stack/disks/artifacts"
  run_capture backup_in "$root/repair"
  [ "$RUN_STATUS" -ne 0 ] || fail "backup followed a symlinked source"
  assert_contains "$OUTPUT" "refusing to follow it" "symlink refusal"
  assert_missing "$root/repair/out"
  ok "a missing or symlinked source is refused before anything is written"
}

test_inner_symlink_is_archived_not_followed() {
  local root archive listing; root=$(new_dir)
  make_stack "$root"
  mkdir -p "$root/outside"
  printf 'do not leak\n' > "$root/outside/secret.txt"
  ln -s "$root/outside" "$root/stack/disks/workspace/export"
  run_capture backup_in "$root" --stamp 20261118T120000Z
  [ "$RUN_STATUS" -eq 0 ] || fail "backup with an inner symlink exited $RUN_STATUS: $OUTPUT"
  archive="$root/out/openchat-backup-20261118T120000Z.tar.gz"
  listing=$(tar -tzf "$archive")
  assert_contains "$listing" "workspace/export" "archive listing"
  assert_not_contains "$listing" "workspace/export/secret.txt" "archive listing"
  assert_not_contains "$(cat "$archive.manifest.txt")" "do not leak" "manifest"
  ok "an inner symlink stays a link; nothing outside the stack is read"
}

test_out_dir_inside_stack_is_refused() {
  local root; root=$(new_dir)
  make_stack "$root"
  run_capture bash "$BACKUP" --stack-dir "$root/stack" --out-dir "$root/stack/backups"
  [ "$RUN_STATUS" -eq 2 ] || fail "an --out-dir inside the stack exited $RUN_STATUS"
  assert_contains "$OUTPUT" "must be outside the stack" "usage error"
  assert_missing "$root/stack/backups"
  ok "an archive destination inside the stack is a usage error"
}

test_unmounted_hans_disk_is_refused() {
  local root; root=$(new_dir)
  make_stack "$root"
  rm -f "$root/stack/disks/hans-data/.openchat-disk"
  run_capture backup_in "$root" --stamp 20261118T130000Z
  [ "$RUN_STATUS" -ne 0 ] || fail "a backup from an unmounted Hans disk succeeded: $OUTPUT"
  assert_contains "$OUTPUT" "hans-data disk is not mounted" "unmounted disk refusal"
  assert_contains "$OUTPUT" "openchat-disks.service" "refusal names the mount unit"
  assert_missing "$root/out"
  ok "an unmounted hans-data image is refused, never archived as an empty directory"
}

test_hans_json_mode_is_warned() {
  local root; root=$(new_dir)
  make_stack "$root"
  chmod 644 "$root/stack/disks/hans-data/hans.json"
  run_capture backup_in "$root" --stamp 20261118T130001Z
  [ "$RUN_STATUS" -eq 0 ] || fail "backup with a world-readable hans.json exited $RUN_STATUS: $OUTPUT"
  assert_contains "$OUTPUT" "hans.json mode is 644, expected 600" "mode warning"
  assert_not_contains "$OUTPUT" "SENTINEL_HANS_SECRET" "warning leaks no secret"
  ok "a readable hans.json is warned about without printing its contents"
}

file_mode() {
  if stat -c %a "$1" >/dev/null 2>&1; then
    stat -c %a "$1"
  else
    stat -f %Lp "$1"
  fi
}

test_dry_run_writes_nothing
test_archive_contents_and_manifest
test_resolves_the_accounts_volume
test_checksum_mismatch_is_detected
test_retention_keeps_n_and_spares_foreign_files
test_refuses_missing_or_symlinked_source
test_inner_symlink_is_archived_not_followed
test_out_dir_inside_stack_is_refused
test_unmounted_hans_disk_is_refused
test_hans_json_mode_is_warned
