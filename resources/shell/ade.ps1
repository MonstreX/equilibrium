# Loaded by ADE into Windows PowerShell and PowerShell 7 after the user's own profile.
# Marks prompts and commands for the app. Keep this file ASCII: it must read the same in every version.

$global:__ade = @{
  Prompt   = $function:prompt
  ReadLine = $function:PSConsoleHostReadLine
  Esc      = [string][char]27
  Bel      = [string][char]7
  Agents   = @{ claude = 'CLAUDE_CONFIG_DIR'; codex = 'CODEX_HOME' }
  Before   = @{}
  Input    = ''
  Number   = ''
  Exit     = $null
  Error    = $null
}

# An agent runs under the profile folder the app wrote for this tab, read at every start. The variable is set while
# PowerShell looks the command up and put back at the next prompt. A function around the command would lose `--`.
# Only .NET calls here: a cmdlet would start another look-up.
$__adeStart = [EventHandler[System.Management.Automation.CommandLookupEventArgs]] {
  param($Source, $Lookup)
  $variable = $global:__ade.Agents[$Lookup.CommandName]
  if (-not $variable -or -not $env:ADE_RUN_DIR) { return }
  $file = [IO.Path]::Combine($env:ADE_RUN_DIR, $Lookup.CommandName)
  if (-not [IO.File]::Exists($file)) { return }
  $folder = [IO.File]::ReadAllText($file).Trim()
  if (-not $folder) { return }
  if (-not $global:__ade.Before.ContainsKey($variable)) {
    $global:__ade.Before[$variable] = [Environment]::GetEnvironmentVariable($variable)
  }
  [Environment]::SetEnvironmentVariable($variable, $folder)
}
# Every script block sets $?, so for all the other commands there must be none: the user, and the prompt below, could not
# see a failure any more. The names are compared by compiled code.
$global:__ade.Lookup = & {
  $types = [Type[]]([object], [System.Management.Automation.CommandLookupEventArgs])
  $source, $lookup = $types | ForEach-Object { [Linq.Expressions.Expression]::Parameter($_) }
  $names = [Collections.Generic.HashSet[string]]::new([string[]]$global:__ade.Agents.Keys, [StringComparer]::OrdinalIgnoreCase)
  $name = [Linq.Expressions.Expression]::Property($lookup, 'CommandName')
  $known = [Linq.Expressions.Expression]::Call(
    [Linq.Expressions.Expression]::Constant($names), $names.GetType().GetMethod('Contains', [Type[]]([string])), $name)
  $start = [Linq.Expressions.Expression]::Invoke([Linq.Expressions.Expression]::Constant($__adeStart), $source, $lookup)
  [Linq.Expressions.Expression]::Lambda(
    $__adeStart.GetType(), [Linq.Expressions.Expression]::IfThen($known, $start),
    [Linq.Expressions.ParameterExpression[]]($source, $lookup)).Compile()
}
$ExecutionContext.InvokeCommand.PreCommandLookupAction = [Delegate]::Combine(
  $ExecutionContext.InvokeCommand.PreCommandLookupAction, $global:__ade.Lookup)
Remove-Variable __adeStart

function global:__ade_time { [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() / 1000 }

# OSC 133: A - prompt, B - input, C;time - command started, D;code;time - command finished, P - the command goes on in
# another line, K - the answer to the app is ready. The word `input` at the end tells the marks of the app from those the
# user may have in the prompt. In D it also says that the shell takes commands from the input field of the app.
# OSC 9;9 - current folder.
function global:prompt {
  $ok = $global:?
  $exit = $global:LASTEXITCODE
  # A failed cmdlet leaves the code of an earlier program as it is.
  $stale = $exit -eq $global:__ade.Exit -and $global:Error.Count -and
    -not [object]::ReferenceEquals($global:Error[0], $global:__ade.Error)
  $code = if ($ok) { 0 } elseif ($exit -and -not $stale) { $exit } else { 1 }
  $global:__ade.Exit = $exit
  $global:__ade.Error = if ($global:Error.Count) { $global:Error[0] }
  $e = $global:__ade.Esc
  $b = $global:__ade.Bel
  foreach ($variable in @($global:__ade.Before.Keys)) {
    $before = $global:__ade.Before[$variable]
    # PowerShell passes a plain $null as an empty string, and newer versions of .NET keep an empty variable.
    if ($null -eq $before) { $before = [NullString]::Value }
    [Environment]::SetEnvironmentVariable($variable, $before)
  }
  $global:__ade.Before.Clear()
  $folder = $ExecutionContext.SessionState.Path.CurrentFileSystemLocation.ProviderPath
  $marks = "$e]133;D;$code;$(__ade_time)$($global:__ade.Input)$b$e]9;9;$folder$b$e]133;A;input$b"
  # The user's own prompt may look at $? and at the last exit code.
  $global:LASTEXITCODE = $exit
  if (-not $ok) { Write-Error 'failed' -ErrorAction Ignore }
  $text = (& $global:__ade.Prompt) -join ''
  $global:LASTEXITCODE = $exit
  "$marks$text$e]133;B;input$b"
}

# Whether the user has set up a status line for this folder or for the profile the agent will run under.
function global:__ade_own_status_line {
  $profileFile = [IO.Path]::Combine($env:ADE_RUN_DIR, 'claude')
  $folder = if ([IO.File]::Exists($profileFile)) { [IO.File]::ReadAllText($profileFile).Trim() }
  if (-not $folder) { $folder = $env:CLAUDE_CONFIG_DIR }
  if (-not $folder) { $folder = [IO.Path]::Combine($env:USERPROFILE, '.claude') }
  $here = [IO.Path]::Combine($ExecutionContext.SessionState.Path.CurrentFileSystemLocation.ProviderPath, '.claude')
  foreach ($file in "$here\settings.local.json", "$here\settings.json", "$folder\settings.json") {
    if ([IO.File]::Exists($file) -and [IO.File]::ReadAllText($file).Contains('"statusLine"')) { return $true }
  }
  $false
}

# Claude tells the app how much of its context and limits is used, if it gets these settings. They are put into the line
# itself: a function around the command would change `--`, commas and pipes. Not in front of a subcommand: Claude would
# take its name for a message. A message has quotes and spaces. A status line of the user stays.
# Codex shows its conversation and its context in the title; a later option of the user counts more.
# Both get the built-in browser, if the app has written how. The option of Codex has no sign that must be masked here.
function global:__ade_line([string]$Line) {
  $found = [regex]::Match($Line, '^\s*(claude|codex)(\.exe|\.cmd)?(?=\s|$)')
  if (-not $found.Success -or -not $env:ADE_RUN_DIR) { return $Line }
  if ($found.Groups[1].Value -eq 'codex') {
    $more = " -c `"tui.terminal_title=['activity','thread-id','context-used']`""
    $file = [IO.Path]::Combine($env:ADE_RUN_DIR, 'browser-codex')
    if ([IO.File]::Exists($file)) { $more += " -c `"$([IO.File]::ReadAllText($file))`"" }
  } else {
    if ($Line.Substring($found.Length) -notmatch '^\s*($|[-|;>#]|"[^"]*\s|''[^'']*\s)') { return $Line }
    $more = ''
    $file = [IO.Path]::Combine($env:ADE_RUN_DIR, 'status-settings.json')
    if ([IO.File]::Exists($file) -and -not (__ade_own_status_line)) {
      $more = " --settings '" + $file.Replace("'", "''") + "'"
    }
    $file = [IO.Path]::Combine($env:ADE_RUN_DIR, 'browser.json')
    if ([IO.File]::Exists($file)) {
      $more += " '--mcp-config=" + $file.Replace("'", "''") + "' --allowedTools=mcp__ade-browser"
    }
    if (-not $more) { return $Line }
  }
  # The user's own alias or function may take other arguments.
  $command = Get-Command $found.Value.Trim() -ErrorAction Ignore | Select-Object -First 1
  if (-not $command -or @('Application', 'ExternalScript') -notcontains $command.CommandType) { return $Line }
  $Line.Insert($found.Length, $more)
}

function global:__ade_mark([string]$Mark) { [Console]::Write("$($global:__ade.Esc)]133;$Mark$($global:__ade.Bel)") }

# The input field of the app. The app writes a request into the file `ask` and presses a key that no keyboard has. The
# request has a kind, a number and the text before and after the cursor, with a zero between them: `run` and `put` put it
# into the line and `complete` asks for names, `take` gives the line back, `history` the commands; `leave` writes `exit`;
# `cancel` or `clear`: in some keyboard layouts PSReadLine takes Ctrl+C for a letter. Every answer has a file with the
# number of its request and ends with the sign 4.
function global:__ade_request {
  # The app may be writing the file: that must be no error for either side.
  $file = [IO.FileStream]::new("$env:ADE_RUN_DIR\ask", 'Open', 'Read', 'ReadWrite, Delete')
  $reader = [IO.StreamReader]::new($file)
  try { $reader.ReadToEnd() } finally { $reader.Dispose() }
}

function global:__ade_ask {
  $kind, $number, $rest = (__ade_request) -split "`n", 3
  # The app is just writing the file; its key comes afterwards.
  if (-not $number) { return }
  # The key of an earlier request has come late and has already brought this one.
  if ($number -eq $global:__ade.Number) { return }
  $global:__ade.Number = $number
  if ($kind -eq 'cancel') { return [Microsoft.PowerShell.PSConsoleReadLine]::CancelLine() }
  if ($kind -eq 'clear') {
    [Microsoft.PowerShell.PSConsoleReadLine]::ClearScreen()
    return __ade_answer $number
  }
  if ($kind -eq 'history') {
    $lines = [Microsoft.PowerShell.PSConsoleReadLine]::GetHistoryItems() | Select-Object -Last 1000
    # PSReadLine adds the commands of other windows after the last one of this shell. Its own arrow keys leave them out.
    $lines = @($lines | Where-Object FromOtherSession) + @($lines | Where-Object { -not $_.FromOtherSession })
    return __ade_answer $number (@($lines | ForEach-Object { $_.CommandLine }) -join "`0")
  }
  if ($kind -eq 'leave') {
    [Microsoft.PowerShell.PSConsoleReadLine]::RevertLine()
    return [Microsoft.PowerShell.PSConsoleReadLine]::Insert('exit')
  }
  $line = $null
  $cursor = 0
  if ($kind -eq 'take') {
    [Microsoft.PowerShell.PSConsoleReadLine]::GetBufferState([ref]$line, [ref]$cursor)
    [Microsoft.PowerShell.PSConsoleReadLine]::RevertLine()
    return __ade_answer $number $line
  }
  $before, $after = $rest -split "`0", 2
  if ($kind -eq 'complete') {
    # The app waits for an answer, also if there is nothing to complete or a completer of the user fails.
    $found = try { TabExpansion2 "$before$after" $before.Length } catch { $null }
    $names = @($found.CompletionMatches | Select-Object -First 200 | ForEach-Object { $_.CompletionText })
    return __ade_answer $number ((@($found.ReplacementIndex, $found.ReplacementLength) + $names) -join "`0")
  }
  [Microsoft.PowerShell.PSConsoleReadLine]::Insert("$before$after")
  if ($kind -eq 'put') { return __ade_answer $number }
  [Microsoft.PowerShell.PSConsoleReadLine]::GetBufferState([ref]$line, [ref]$cursor)
  $errors = $null
  $null = [System.Management.Automation.Language.Parser]::ParseInput($line, [ref]$null, [ref]$errors)
  if (@($errors | Where-Object { $_.IncompleteInput }).Count) { __ade_mark 'P;input' }
}

function global:__ade_answer([string]$Number, [string]$Text) {
  [IO.File]::WriteAllText("$env:ADE_RUN_DIR\answer-$Number", "$Text$([char]4)")
  __ade_mark K
}

if ($env:ADE_RUN_DIR -and (Get-Module PSReadLine)) {
  try {
    Set-PSReadLineKeyHandler -Chord 'Ctrl+Alt+Shift+F12' -ScriptBlock { __ade_ask }
    $global:__ade.Input = ';input'
  } catch { $global:__ade.Input = '' }
}

if ($global:__ade.ReadLine) {
  function global:PSConsoleHostReadLine {
    $line = & $global:__ade.ReadLine
    if ("$line".Trim()) { __ade_mark "C;$(__ade_time);input" }
    # The line of the user counts more than the status.
    try { __ade_line $line } catch { $line }
  }
}
