# Builds the FitSure phone app (with Health Connect) and installs it on the connected Android phone.
# Windows limits file paths to 260 characters and the native build exceeds that inside a deep folder,
# so the project is copied to C:\fsm and the native build files go to C:\b. Run: powershell -File scripts\build-android.ps1
# Add -Release to build a standalone FitSure.apk (web app bundled inside, Render API) and copy it to Downloads.
param([switch]$Release)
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

# Build the phone web app so it can be bundled inside the APK (opens instantly, no server needed).
$web = Join-Path $PSScriptRoot '..\mobile-app' | Resolve-Path
Push-Location $web
try { npx vite build } finally { Pop-Location }

Push-Location $dst
try {
  npx expo prebuild --platform android --no-install
  $assets = Join-Path $dst 'android\app\src\main\assets\app'
  New-Item -ItemType Directory -Force $assets | Out-Null
  # test PDFs/photos in dist\samples are not needed on the phone
  robocopy "$web\dist" $assets /E /XD "$web\dist\samples" /NFL /NDL /NJH /NJS /NP | Out-Null
  $gradle = Join-Path $dst 'android\app\build.gradle'
  $text = Get-Content $gradle -Raw
  if ($text -notmatch 'buildStagingDirectory') {
    $text = $text -replace '(?m)^android \{', "android {`n    externalNativeBuild {`n        cmake {`n            buildStagingDirectory = file(`"C:/b`")`n        }`n    }"
    Set-Content $gradle $text -NoNewline
  }
  if ($Release) {
    $env:EXPO_PUBLIC_API_URL = 'https://health-app-4qiu.onrender.com'
    Push-Location (Join-Path $dst 'android')
    try { .\gradlew.bat assembleRelease --no-daemon } finally { Pop-Location }
    $apk = Get-ChildItem (Join-Path $dst 'android\app\build\outputs\apk\release') -Filter *.apk | Select-Object -First 1
    Copy-Item $apk.FullName (Join-Path $env:USERPROFILE 'Downloads\FitSure.apk') -Force
    Write-Host "FitSure.apk updated in Downloads ($([math]::Round($apk.Length/1MB,1)) MB)"
  } else {
    npx expo run:android --no-bundler
  }
} finally {
  Pop-Location
}
