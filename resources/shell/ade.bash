# Started by ADE as `bash --rcfile ade.bash -i`, in WSL and in Git Bash.
# Loads the user's own files as a login shell does, then marks prompts and commands for the app.
# Variables that may be missing are read as ${NAME-}: the user may have switched on `set -u`.

# Not inside a function: there `declare` in the user's files would create local variables that vanish at its end.
[ -r /etc/profile ] && . /etc/profile
if [ -r ~/.bash_profile ]; then
  . ~/.bash_profile
elif [ -r ~/.bash_login ]; then
  . ~/.bash_login
elif [ -r ~/.profile ]; then
  . ~/.profile
elif [ -r ~/.bashrc ]; then
  # No login files at all: the plain interactive file is still the user's.
  . ~/.bashrc
fi

# The settings file whose status line Claude uses here: the folder comes before the profile ($1).
__ade_status_line() {
  local file
  for file in "$PWD/.claude/settings.local.json" "$PWD/.claude/settings.json" "$1/settings.json"; do
    if command grep -qs '"statusLine"' "$file"; then
      printf %s "$file"
      return
    fi
  done
}

# Whether options may stand before the first argument ($1) of Claude. Not in front of a subcommand: Claude would take its
# name for a message. A message has spaces.
__ade_takes_options() {
  case $1 in
    '' | -* | *[[:space:]]*) ;;
    *) return 1 ;;
  esac
}

# Whether Claude gets the settings of the app ($1), with the profile $2. The user's own status line must not get lost:
# the settings have to contain the one that is set up now.
__ade_wants_status() {
  local line known=
  [ -r "$1" ] || return 1
  line=$(__ade_status_line "$2")
  if [ -r "$ADE_RUN_DIR/status-line" ]; then known=$(<"$ADE_RUN_DIR/status-line"); fi
  [ "$line" = "$known" ] && { [ -z "$line" ] || [ "$1" -nt "$line" ]; }
}

# An agent runs under the profile folder the app wrote for this tab, read at every start. Claude also gets settings
# that make it tell the app how much of its context and limits is used, and Codex an option that makes it show its
# conversation and its context in the title; a later option of the user counts more. Both get the built-in browser, if
# the app has written how. The user's own alias or function with this name stays in use; inside it the name means the
# program.
__ade_agent() {
  local __ade_variable=$1 __ade_name=$2 __ade_own=$3 __ade_dir=
  local __ade_settings=${ADE_RUN_DIR-}/status-settings.json
  shift 3
  if [ -n "${ADE_RUN_DIR-}" ] && [ -r "$ADE_RUN_DIR/$__ade_name" ]; then
    __ade_dir=$(<"$ADE_RUN_DIR/$__ade_name")
  fi
  if [ -n "$__ade_dir" ]; then local -x "$__ade_variable=$__ade_dir"; fi
  if [ -n "${__ade_inside-}" ] || [ -z "$__ade_own" ]; then
    if [ "$__ade_name" = claude ] && __ade_takes_options "${1-}"; then
      if __ade_wants_status "$__ade_settings" "${CLAUDE_CONFIG_DIR:-$HOME/.claude}"; then
        set -- --settings "$__ade_settings" "$@"
      fi
      if [ -r "${ADE_RUN_DIR-}/browser.json" ]; then
        set -- "--mcp-config=$ADE_RUN_DIR/browser.json" --allowedTools=mcp__ade-browser "$@"
      fi
    fi
    if [ "$__ade_name" = codex ]; then
      if [ -r "${ADE_RUN_DIR-}/browser-codex" ]; then set -- -c "$(<"$ADE_RUN_DIR/browser-codex")" "$@"; fi
      set -- -c "tui.terminal_title=['activity','thread-id','context-used']" "$@"
    fi
    command "$__ade_name" "$@"
  else
    local __ade_inside=1
    eval "$__ade_own \"\$@\""
  fi
}

__ade_wrap() {
  local name=$1 variable=$2 own= text
  if alias "$name" >/dev/null 2>&1; then
    own=${BASH_ALIASES[$name]}
    unalias "$name"
  elif declare -F "$name" >/dev/null; then
    text=$(declare -f "$name")
    own=__ade_own_$name
    eval "$own ${text#"$name"}"
  fi
  printf -v own %q "$own"
  eval "function $name { __ade_agent $variable $name $own \"\$@\"; }"
}
__ade_wrap claude CLAUDE_CONFIG_DIR
__ade_wrap codex CODEX_HOME
unset -f __ade_wrap

# OSC 133: A - prompt, B - input, C;time - command started, D;code;time - command finished, P - the command goes on in
# another line, E - a key of the app has come, and bash draws the prompt again, K - the answer to the app is ready. The
# word `input` at the end tells the marks of the app from those the user may have in the prompt. In D it also says that the
# shell takes commands from the input field of the app: another shell inside may inherit the prompt, but not this function.
# OSC 9;9 - current folder.
__ade_finished() {
  local code=$?
  printf '\e]133;D;%s;%s%s\a' "$code" "${EPOCHREALTIME-}" "${__ade_input-}"
  return "$code"
}

# The input field of the app. The app writes a request into the file `ask` and presses a key that no keyboard has. The
# request has a kind, a number and the text before and after the cursor, with a zero between them: `run`, `put` or
# `complete` put it into the line, and the next key enters or completes it; `take` gives the line back, `history` the
# commands. Another key gives the line back after a completion. Every answer has a file with the number of its request
# and ends with the sign 4.
__ade_ask() {
  local kind number before= after=
  printf '\e]133;E;input\a'
  {
    IFS= read -r kind
    IFS= read -r number
    IFS= read -r -d '' before
    IFS= read -r -d '' after
  } <"$ADE_RUN_DIR/ask"
  # The app is just writing the file; its key comes afterwards.
  [ -z "$number" ] && return
  # The key of an earlier request has come late and has already brought this one.
  [ "$number" = "${__ade_number-}" ] && return
  __ade_number=$number
  case $kind in
    take) __ade_give ;;
    history)
      # Not inside of `$(…)`: there `fc` takes the last command for its own call and leaves it out.
      {
        fc -l -1000 2>/dev/null
        printf '\4'
      } >"$ADE_RUN_DIR/answer-$__ade_number"
      printf '\e]133;K\a'
      ;;
    put)
      READLINE_LINE=$before$after
      READLINE_POINT=${#before}
      printf '\4' >"$ADE_RUN_DIR/answer-$number"
      printf '\e]133;K\a'
      ;;
    *)
      READLINE_LINE=$before$after
      READLINE_POINT=${#before}
      ;;
  esac
}

__ade_give() {
  local line=$READLINE_LINE point=$READLINE_POINT
  printf '\e]133;E;input\a'
  printf '%s\0%s\4' "${line:0:point}" "${line:point}" >"$ADE_RUN_DIR/answer-$__ade_number"
  READLINE_LINE= READLINE_POINT=0
  printf '\e]133;K\a'
}

if [ -n "${ADE_RUN_DIR-}" ]; then
  for __ade_keys in emacs vi-insert vi-command; do
    bind -m "$__ade_keys" -x '"\e[24;8~": __ade_ask'
    bind -m "$__ade_keys" -x '"\e[23;8~": __ade_give'
  done
  # Git Bash loses the first sign after its terminal has got a new size, so the app sends this one before its keys.
  # The keys of emacs have it already.
  for __ade_keys in vi-insert vi-command; do
    bind -m "$__ade_keys" '"\C-@": set-mark'
  done
  unset __ade_keys
  __ade_input=';input'
  # A question about many names would take the next key of the app for its answer.
  bind 'set completion-query-items 0'
  bind 'set page-completions off'
fi

__ade_prompt() {
  local folder=$PWD
  # Without a program of its own: in Git Bash every start of one is felt at the prompt.
  if [ -n "${MSYSTEM-}" ]; then
    folder=$(pwd -W)
    folder=${folder//\//\\}
  fi
  printf '\e]9;9;%s\a' "$folder"
  # Tools such as starship build PS1 anew for every prompt, so it is wrapped every time it lost the marks.
  # Marks of the user's own do not count.
  case $PS1 in
    *'133;A;input'*) ;;
    *) PS1='\[\e]133;A;input\a\]'"$PS1"'\[\e]133;B;input\a\]' ;;
  esac
  case $PS2 in
    *'133;P;input'*) ;;
    *) PS2="$PS2"'\[\e]133;P;input\a\]' ;;
  esac
}

__ade_install() {
  local IFS=$'\n'
  local own="${PROMPT_COMMAND[*]-}"
  unset PROMPT_COMMAND
  PROMPT_COMMAND="__ade_finished${own:+$IFS$own}"$'\n'"__ade_prompt"
  PS0="${PS0-}"'\e]133;C;${EPOCHREALTIME-};input\a'
}
__ade_install
unset -f __ade_install
