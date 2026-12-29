# ADR-0002: Keep the processes of a tab in a Windows job object

- Date: 2026-12-25
- Status: accepted

## Context
Closing a tab has to end everything started from it. `taskkill /T` follows the parent process, but Git Bash breaks that
chain on every start, and `cmd /c start` leaves a child whose parent has exited. Such programs stayed alive.

## Decision
A helper process (`resources/shell/jobs.ps1`, Windows PowerShell with a few Win32 calls) holds one job object per tab.
The app adds the shell right after its start; Windows adds all later descendants. Closing the tab ends the job.
Windows gives the number of an ended process to a new one, so a process is added only if its parent is known and
older than it, and a shell only if it is a child of the core (ADR-0003).
Processes in WSL are not in a job, they are found by the variable `ADE_TAB` in their environment.

## Alternatives
- A native Node module or an FFI library: a new dependency that has to be built for every Electron version.
- Searching for processes by an environment variable, as in WSL: Windows gives no supported way to read it.

## Consequences
- If the core fails, Windows closes the jobs and nothing stays behind.
- One more `powershell.exe` runs while the app is open. If it is lost, Windows ends the programs of all tabs; the
  next tab starts a new helper. There is no fallback to `taskkill /T`: it may end programs of others.
- Windowed programs started from a tab end with the tab as well.
