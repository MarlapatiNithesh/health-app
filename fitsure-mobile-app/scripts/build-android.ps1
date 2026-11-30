# Builds the FitSure phone app (with Health Connect) and installs it on the connected Android phone.
# Windows limits file paths to 260 characters and the native build exceeds that inside a deep folder,
# so the project is copied to C:\fsm and the native build files go to C:\b. Run: powershell -File scripts\build-android.ps1
$ErrorActionPreference = 'Stop'
$src = Join-Path $PSScriptRoot '..\expo-mobile' | Resolve-Path
$dst = 'C:\fsm'

if (Test-Path $dst) {
  # an empty-folder mirror clears paths that are too long for Remove-Item
  $empty = Join-Path $env:TEMP 'fsm_empty'; New-Item -ItemType Directory -Force $empty | Out-Null
  robocopy $empty $dst /MIR /NFL /NDL /NJH /NJS /NP | Out-Null
  Remove-Item -Recurse -Force $dst -ErrorAction SilentlyContinue
}
# Copy everything except the generated native folders (only the top-level android and .expo are skipped).
robocopy $src $dst /E /XD "$src\android" "$src\.expo" /NFL /NDL /NJH /NJS /NP | Out-Null

Push-Location $dst
try {
  npx expo prebuild --platform android --no-install
  $gradle = Join-Path $dst 'android\app\build.gradle'
  $text = Get-Content $gradle -Raw
  if ($text -notmatch 'buildStagingDirectory') {
    $text = $text -replace '(?m)^android \{', "android {`n    externalNativeBuild {`n        cmake {`n            buildStagingDirectory = file(`"C:/b`")`n        }`n    }"
    Set-Content $gradle $text -NoNewline
  }
  npx expo run:android --no-bundler
} finally {
  Pop-Location
}
