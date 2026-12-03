#!/bin/sh
# Installs the latest JuliePDF release on a Mac:
#
#   curl -fsSL https://raw.githubusercontent.com/Manuel-Schmid/jPDF/main/scripts/install.sh | sh
#
# The app isn't notarized by Apple. macOS blocks such apps when a browser
# marked them as downloaded from the internet (quarantine); curl doesn't.
set -eu

fail() {
  echo "$1" >&2
  exit 1
}

# A function called on the last line, so a download that breaks off runs nothing.
main() {
  [ "$(uname -s)" = Darwin ] || fail 'This script is for macOS.'
  macos=$(sw_vers -productVersion)
  [ "${macos%%.*}" -ge 13 ] || fail "JuliePDF needs macOS 13 or later (this is $macos)."
  if pgrep -x juliepdf >/dev/null; then
    fail 'JuliePDF is running. Save your PDFs, quit it and run this command again.'
  fi

  releases=https://github.com/Manuel-Schmid/jPDF/releases
  version=$(curl -fsSL "$releases/latest/download/latest.json" |
    sed -n 's/^ *"version": *"\([0-9.]*\)".*/\1/p')
  [ -n "$version" ] || fail 'Could not find the latest JuliePDF version.'

  # Accounts without admin rights can't write to /Applications.
  apps=/Applications
  if [ ! -w "$apps" ]; then
    apps=$HOME/Applications
    mkdir -p "$apps"
  fi
  app=$apps/JuliePDF.app

  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  echo "Downloading JuliePDF $version..."
  curl -fL --progress-bar -o "$tmp/app.tar.gz" \
    "$releases/download/v$version/JuliePDF_${version}_universal.app.tar.gz"
  tar -xzf "$tmp/app.tar.gz" -C "$tmp"

  # An installed copy is put back if the new one can't take its place.
  if [ -e "$app" ]; then mv "$app" "$tmp/old.app"; fi
  if ! mv "$tmp/JuliePDF.app" "$app"; then
    if [ -e "$tmp/old.app" ]; then
      rm -rf "$app"
      mv "$tmp/old.app" "$app"
    fi
    fail "Could not install JuliePDF in $apps."
  fi

  echo "JuliePDF $version is installed in $apps."
  open "$app"
}

main
