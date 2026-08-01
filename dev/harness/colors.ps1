# Dev harness - ANSI color sheet. Prints every palette the terminal has to
# render, so one screenshot shows contrast problems at a glance.
# Run it through the shot tool:
#   node dev/harness/shot.mjs --light --macro "& dev/harness/colors.ps1<enter>"
#
# Writes through [Console] on purpose: pwsh 7 strips escape sequences out of
# Write-Host output when $PSStyle.OutputRendering decides the host is plain.

$e = [char]27
$reset = "${e}[0m"
$names = @('blk', 'red', 'grn', 'yel', 'blu', 'mag', 'cyn', 'wht')

function Write-Row([string] $label, [string] $body) {
    [Console]::Write(("{0,-15}{1}`r`n" -f $label, $body))
}

$fgNormal = ''
$fgBright = ''
$bgNormal = ''
$bgBright = ''
for ($i = 0; $i -lt 8; $i++) {
    $fgNormal += "${e}[$(30 + $i)m $($names[$i]) $reset"
    $fgBright += "${e}[$(90 + $i)m $($names[$i]) $reset"
    $bgNormal += "${e}[$(40 + $i)m $($names[$i]) $reset"
    $bgBright += "${e}[$(100 + $i)m $($names[$i]) $reset"
}
Write-Row 'fg 30-37' $fgNormal
Write-Row 'fg 90-97' $fgBright
Write-Row 'bg 40-47' $bgNormal
Write-Row 'bg 100-107' $bgBright

# Default foreground on every background: the combination TUI apps use most.
$onBg = ''
for ($i = 0; $i -lt 8; $i++) { $onBg += "${e}[$(40 + $i)m text $reset" }
Write-Row 'text on bg' $onBg

Write-Row 'attributes' "${e}[1mbold$reset ${e}[2mdim$reset ${e}[3mitalic$reset ${e}[4munderline$reset ${e}[7minverse$reset"

# 256-color ramps: the greys are what dim UI chrome uses.
$cube = ''
foreach ($i in 16, 52, 88, 124, 160, 196, 22, 58, 94, 130, 166, 202, 28, 64, 100, 136) {
    $cube += "${e}[38;5;${i}m##$reset"
}
Write-Row '256 fg' $cube
$greys = ''
foreach ($i in 232..255) { $greys += "${e}[38;5;${i}m#$reset" }
Write-Row '256 grey' $greys

# Claude Code paints its diff with truecolor. These are its real theme values,
# so the rows show exactly how each theme looks on this background.
Write-Row 'cc theme=dark' "${e}[48;2;34;92;43m added ${reset}${e}[48;2;122;41;54m removed ${reset}${e}[38;2;153;153;153m inactive ${reset}${e}[38;2;255;255;255m text ${reset}"
Write-Row 'cc theme=light' "${e}[48;2;105;219;124m added ${reset}${e}[48;2;255;168;180m removed ${reset}${e}[38;2;102;102;102m inactive ${reset}${e}[38;2;0;0;0m text ${reset}"

Write-Row 'COLORFGBG' "[$env:COLORFGBG]"
