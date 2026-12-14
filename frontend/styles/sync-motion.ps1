# The offline service allowlists style.css. Mirror only the generated suffix.
$ErrorActionPreference = 'Stop'
$sheet = Join-Path $PSScriptRoot 'style.css'
$motion = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'motion.css'))
$current = [IO.File]::ReadAllText($sheet)
$marker = '/* Generated from motion.css */'
$index = $current.IndexOf($marker, [StringComparison]::Ordinal)
if ($index -lt 0 -or $index -ne $current.LastIndexOf($marker, [StringComparison]::Ordinal)) {
    throw 'Expected exactly one motion section marker in style.css.'
}
$prefix = $current.Substring(0, $index + $marker.Length)
[IO.File]::WriteAllText($sheet, $prefix + "`r`n" + $motion, [Text.UTF8Encoding]::new($false))
