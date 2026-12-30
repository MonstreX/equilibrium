import { type RunResult, whyFailed } from "./exec";
import { type Holder, TAB_VARIABLE } from "./host-contract";

/**
 * The kernel lists every lock with the program that has it, and the way up leads to the program with a window. Files of
 * several disks may have the same number, and some file systems tell another disk there than `stat` does, so the program
 * has to have this very file open. `comm` is cut to 15 letters, and Node 24 calls itself `MainThread` in it: only a
 * script is named by it. Goes to `sh` as its input: on the way into WSL a backslash in an argument would change.
 */
const LOOK = String.raw`
node=$(stat -Lc %i -- "$1" 2>/dev/null) || exit 0
number=
for one in $(awk -v node="$node" '$2 == "FLOCK" { split($6, at, ":"); if (at[3] == node) print $5 }' /proc/locks); do
  for open in "/proc/$one/fd/"*; do
    if [ "$open" -ef "$1" ]; then number=$one; break 2; fi
  done
done
name_of() {
  file=$(readlink "/proc/$1/exe" | sed 's/ (deleted)$//')
  # The program of another user.
  [ -n "$file" ] || file=$(tr '\0' '\n' < "/proc/$1/cmdline" | head -n 1 | cut -d ' ' -f 1)
  file=$(basename -- "$file")
  case "$file" in
    ''|python*|perl*) cat "/proc/$1/comm" ;;
    *) printf '%s\n' "$file" ;;
  esac
}
step=0
while [ "$number" -gt 1 ] 2>/dev/null && [ -r "/proc/$number/status" ] && [ $step -lt 12 ]; do
  if tr '\0' '\n' < "/proc/$number/environ" 2>/dev/null | grep -q '^${TAB_VARIABLE}='; then echo own; fi
  printf '%s\t%s\t%s\n' "$number" "$(name_of "$number")" "$(tr '\0\n\t' '   ' < "/proc/$number/cmdline")"
  number=$(awk '/^PPid:/ { print $2 }' "/proc/$number/status")
  step=$((step + 1))
done
exit 0`;

/** `runHere` runs a program in the system the file is in. Fails if nobody can tell. */
export async function heldInLinux(
  file: string,
  runHere: (command: string, args: string[], input: string) => Promise<RunResult>,
): Promise<Holder | undefined> {
  const answer = await runHere("sh", ["-s", "--", file], LOOK);
  if (answer.code !== 0) throw new Error(whyFailed(answer));
  const lines = answer.stdout.split("\n").filter(Boolean);
  const programs = lines
    .map((line) => line.split("\t"))
    .filter((parts) => parts.length === 3)
    .map(([pid, name, line]) => ({ pid: Number(pid), file: name, title: "", line: line.trim() }));
  return programs.length > 0 ? { programs, isOwn: lines.includes("own") } : undefined;
}
