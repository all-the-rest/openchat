#!/usr/bin/env bash
# Sourced, not executed: one AUTH_MODE reader for the deploy scripts (#112).
#
# It resolves a value the way the BFF and Docker Compose actually see it:
#   * only the last AUTH_MODE= assignment counts;
#   * the value is trimmed (the BFF trims every scalar, env-parse.ts read());
#   * one matching pair of surrounding quotes is removed;
#   * in an unquoted value an inline comment starts at whitespace + `#`
#     (Compose's env-file rule; `header#x` stays literal);
#   * CRLF line endings are stripped.
#
# `effective_auth_mode` also applies the BFF default: an absent or empty value
# boots as `session` (parseAuthMode). Consumers must agree with that default,
# but treat any OTHER unknown value as unsafe: the BFF refuses to boot in
# production, and callers that must choose (the Caddy renderer) keep the gate.

normalize_auth_mode() { # raw value
  local value=$1
  value=${value%$'\r'}
  value=${value#"${value%%[![:space:]]*}"}
  value=${value%"${value##*[![:space:]]}"}
  case "$value" in
    \"*)
      value=${value#\"}
      value=${value%%\"*}
      ;;
    \'*)
      value=${value#\'}
      value=${value%%\'*}
      ;;
    *)
      value=${value%%[[:space:]]#*}
      value=${value%"${value##*[![:space:]]}"}
      ;;
  esac
  printf '%s\n' "$value"
}

read_auth_mode() { # env file; prints the normalized last value (may be empty)
  local file=$1 line
  if [ ! -f "$file" ]; then
    printf '\n'
    return 0
  fi
  line=$(sed -n 's/^[[:space:]]*AUTH_MODE=//p' "$file" | tail -n 1)
  normalize_auth_mode "$line"
}

effective_auth_mode() { # env file; empty means the BFF's session default
  local mode
  mode=$(read_auth_mode "$1")
  [ -n "$mode" ] || mode=session
  printf '%s\n' "$mode"
}
