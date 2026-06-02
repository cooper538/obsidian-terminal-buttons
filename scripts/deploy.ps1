<#
  deploy.ps1 — build is assumed done; copy the plugin into the vault.
  Copies main.js, manifest.json, styles.css and the node-pty runtime payload
  into <vault>\.obsidian\plugins\terminal-buttons\.

  Usage:
    pwsh -File scripts/deploy.ps1 -VaultPlugins "C:\path\to\vault\.obsidian\plugins"
  or set $env:OBSIDIAN_PLUGINS_DIR and run without arguments.
#>
param(
  [string]$VaultPlugins = $env:OBSIDIAN_PLUGINS_DIR,
  [string]$PluginId = "terminal-buttons"
)
$ErrorActionPreference = "Stop"
if (-not $VaultPlugins) {
  throw "No vault plugins folder given. Pass -VaultPlugins <path> or set `$env:OBSIDIAN_PLUGINS_DIR."
}
$repo = Split-Path $PSScriptRoot -Parent
$dest = Join-Path $VaultPlugins $PluginId

if (-not (Test-Path (Join-Path $repo "main.js"))) {
  throw "main.js not found — run `npm run build` first."
}

New-Item -ItemType Directory -Force -Path $dest | Out-Null
Copy-Item (Join-Path $repo "main.js") $dest -Force
Copy-Item (Join-Path $repo "manifest.json") $dest -Force
Copy-Item (Join-Path $repo "styles.css") $dest -Force

# node-pty runtime payload (native terminal)
$srcPkg = Join-Path $repo "node_modules\@homebridge\node-pty-prebuilt-multiarch"
$rel = Join-Path $srcPkg "build\Release"
if (Test-Path (Join-Path $rel "pty.node")) {
  $destPkg = Join-Path $dest "node_modules\@homebridge\node-pty-prebuilt-multiarch"
  New-Item -ItemType Directory -Force -Path "$destPkg\build\Release","$destPkg\lib" | Out-Null
  Copy-Item (Join-Path $srcPkg "package.json") $destPkg -Force
  Copy-Item (Join-Path $srcPkg "lib\*") "$destPkg\lib\" -Recurse -Force
  # Native binaries rarely change and get locked while Obsidian runs — copy only
  # if missing, and tolerate locks (best-effort).
  foreach ($f in @("pty.node","conpty.node","conpty_console_list.node","winpty.dll","winpty-agent.exe")) {
    $target = Join-Path "$destPkg\build\Release" $f
    if (-not (Test-Path $target)) {
      try { Copy-Item (Join-Path $rel $f) $target -Force } catch { Write-Output "skip locked: $f" }
    }
  }
  Write-Output "deployed plugin (+ node-pty payload) -> $dest"
} else {
  Write-Output "WARNING: node-pty not built (run scripts/rebuild-pty.ps1). Deployed JS only -> $dest"
}
