# Installs the latest JuliePDF release on Windows, for the current user:
#
#   irm https://raw.githubusercontent.com/Manuel-Schmid/jPDF/main/scripts/install.ps1 | iex
#
# The release isn't code-signed. SmartScreen warns about such installers when
# a browser marked them as downloaded from the internet; PowerShell doesn't.
#
# `iex` runs this in the user's own session, hence the script block (nothing
# leaks into it) and no `exit` (it would close their window). Must work in
# Windows PowerShell 5.1, and stay ASCII, which it reads in any encoding.
& {
  $ErrorActionPreference = 'Stop'
  # The progress bar makes 5.1 download many times slower.
  $ProgressPreference = 'SilentlyContinue'
  [Net.ServicePointManager]::SecurityProtocol =
    [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  # The installer would close a running JuliePDF, with any unsaved changes.
  if (Get-Process juliepdf -ErrorAction SilentlyContinue) {
    throw 'JuliePDF is running. Save your PDFs, close it and run this command again.'
  }

  $releases = 'https://github.com/Manuel-Schmid/jPDF/releases'
  $version = (Invoke-RestMethod "$releases/latest/download/latest.json").version
  if (-not $version) { throw 'Could not find the latest JuliePDF version.' }

  $dir = Join-Path ([IO.Path]::GetTempPath()) "juliepdf-$([guid]::NewGuid())"
  $null = New-Item -ItemType Directory $dir
  try {
    $setup = Join-Path $dir "JuliePDF_${version}_x64-setup.exe"
    Write-Host "Downloading JuliePDF $version..."
    Invoke-WebRequest -UseBasicParsing "$releases/download/v$version/JuliePDF_${version}_x64-setup.exe" -OutFile $setup

    Write-Host 'Installing...'
    # /P: only a progress bar, no questions. /R: start JuliePDF afterwards.
    # Not `-Wait`, which would also wait for that JuliePDF to be closed.
    $process = Start-Process $setup -ArgumentList '/P', '/R' -PassThru
    $null = $process.Handle # without it, 5.1 doesn't keep the exit code
    $process.WaitForExit()
    if ($process.ExitCode -ne 0) { throw "The installer failed (exit code $($process.ExitCode))." }
    Write-Host "JuliePDF $version is installed. You'll find it in the Start menu."
  } finally {
    Remove-Item $dir -Recurse -Force -ErrorAction SilentlyContinue
  }
}
