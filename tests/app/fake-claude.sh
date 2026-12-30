#!/bin/sh
# Stands in for Claude Code inside WSL in the live tests: the user's real agent is never started.
case "$*" in
  "auth status") echo '{"loggedIn": true, "email": "wsl@test", "subscriptionType": "pro"}' ;;
  "--version") echo "9.8.6 (Claude Code)" ;;
  "-p "*)
    echo '{"type":"assistant","usage_report":{"rate_limits":{"limits":[{"kind":"session","percent":33,"resets_at":"2099-01-01T00:00:00Z"}]}}}'
    ;;
  *--input-format*) exec node "$(dirname "$0")/fake-chat.mjs" "$@" ;;
  *) echo "profile=[$CLAUDE_CONFIG_DIR] args=[$*]" ;;
esac
