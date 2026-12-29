/**
 * Runs the user's own shell; another one than bash works without the marks.
 * `$0` is the script for bash, `$1` a message to show first. With `$2` the tab is for an agent: only the script knows
 * its profile, so bash is started from the user's shell and has the same variables. An ordinary tab with another shell
 * gets the profiles only once, when it is opened, and says so with `$3`. `$4` is the shell if it is known already.
 */
export const START_LOGIN_SHELL =
  '[ -n "$1" ] && printf "%s\\n" "$1"; shell=$4; [ -n "$shell" ] || shell=$(getent passwd "$(id -u)" | cut -d: -f7); ' +
  'case "$shell" in */bash|"") exec bash --rcfile "$0" -i;; esac; ' +
  'if [ -z "$2" ]; then claude=$(cat "$ADE_RUN_DIR/claude" 2>/dev/null); codex=$(cat "$ADE_RUN_DIR/codex" 2>/dev/null); ' +
  '[ -n "$claude" ] && export CLAUDE_CONFIG_DIR="$claude"; [ -n "$codex" ] && export CODEX_HOME="$codex"; ' +
  'printf "%s\\n" "$3"; exec "$shell" -l; fi; ' +
  'export ADE_RC="$0"; exec "$shell" -l -i -c \'exec bash --rcfile "$ADE_RC" -i\'';
