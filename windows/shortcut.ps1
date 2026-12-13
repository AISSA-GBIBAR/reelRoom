$ErrorActionPreference = 'Stop'
$python = (Get-Command python.exe).Source
$pythonw = Join-Path (Split-Path $python) 'pythonw.exe'
if (!(Test-Path -LiteralPath $pythonw)) { throw "Python for Windows is required." }
$desktop = [Environment]::GetFolderPath('Desktop')
$link = Join-Path $desktop 'Reelroom.lnk'
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($link)
if ((Test-Path -LiteralPath $link) -and $shortcut.Description -ne 'Open your local Reelroom video library') { throw "A different Reelroom shortcut already exists." }
$shortcut.TargetPath = $pythonw
$project = Split-Path $PSScriptRoot
$shortcut.Arguments = '"' + (Join-Path $project 'app.py') + '"'
$shortcut.WorkingDirectory = $project
$shortcut.IconLocation = (Join-Path $project 'frontend\assets\Reelroom.ico') + ',0'
$shortcut.Description = 'Open your local Reelroom video library'
$shortcut.Save()
Write-Output $link

