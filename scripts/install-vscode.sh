#!/usr/bin/env bash
set -euo pipefail

# Install CodeGroups into the system VS Code installation.
#
# Usage:
#   scripts/install-vscode.sh                 # build a VSIX and install it
#   scripts/install-vscode.sh --package-only  # build ./codegroups.vsix only
#   scripts/install-vscode.sh --uninstall     # remove the extension
#
# Set VSCODE_CLI to use a specific binary (default: code, then code-insiders,
# then codium).

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODE="${1:-install}"

if [ "$MODE" = "--uninstall" ]; then
  CLI="${VSCODE_CLI:-}"
  if [ -z "$CLI" ]; then
    for candidate in code code-insiders codium; do
      if command -v "$candidate" >/dev/null 2>&1; then CLI="$candidate"; break; fi
    done
  fi
  if [ -z "$CLI" ]; then
    echo "No VS Code CLI found. Set VSCODE_CLI to the 'code' binary." >&2
    exit 1
  fi
  "$CLI" --uninstall-extension codegroups.codegroups
  echo "Uninstalled codegroups.codegroups. Reload VS Code."
  exit 0
fi

PY="$(for candidate in python3 python py; do
  if command -v "$candidate" >/dev/null 2>&1 && "$candidate" -c '' >/dev/null 2>&1; then
    echo "$candidate"; break
  fi
done)"
if [ -z "$PY" ]; then
  echo "A working Python 3 interpreter is required to package the VSIX." >&2
  exit 1
fi

OUT="$ROOT/codegroups.vsix"
if [ "$MODE" = "--package-only" ]; then
  OUT="${2:-$OUT}"
fi

"$PY" - "$ROOT" "$OUT" <<'PY'
import json
import sys
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

root = Path(sys.argv[1])
out = Path(sys.argv[2])
pkg = json.loads((root / "package.json").read_text(encoding="utf-8"))
publisher = pkg["publisher"]
name = pkg["name"]
version = pkg["version"]
engine = pkg.get("engines", {}).get("vscode", "*")
display_name = pkg.get("displayName", name)
description = pkg.get("description", "")

files = [root / "package.json", root / "README.md"]
for directory in ("src", "shared", "relay"):
    base = root / directory
    if base.is_dir():
        files.extend(sorted(base.rglob("*.js")))
files = [path for path in files if path.is_file()]

manifest = f'''<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
  <Metadata>
    <Identity Language="en-US" Id="{name}" Version="{version}" Publisher="{publisher}" />
    <DisplayName>{escape(display_name)}</DisplayName>
    <Description xml:space="preserve">{escape(description)}</Description>
    <Tags>collaboration, pair-programming, editor</Tags>
    <GalleryFlags>Public</GalleryFlags>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="{escape(engine)}" />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="workspace" />
    </Properties>
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code" />
  </Installation>
  <Dependencies />
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />
  </Assets>
</PackageManifest>
'''

content_types = '''<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="js" ContentType="application/javascript" />
  <Default Extension="json" ContentType="application/json" />
  <Default Extension="md" ContentType="text/markdown" />
  <Default Extension="vsixmanifest" ContentType="text/xml" />
  <Default Extension="xml" ContentType="text/xml" />
</Types>
'''

out.parent.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
    archive.writestr("extension.vsixmanifest", manifest)
    archive.writestr("[Content_Types].xml", content_types)
    for path in files:
        archive.write(path, "extension/" + path.relative_to(root).as_posix())

print(f"{publisher}.{name}")
PY

if [ "$MODE" = "--package-only" ]; then
  echo "Packaged $OUT"
  exit 0
fi

CLI="${VSCODE_CLI:-}"
if [ -z "$CLI" ]; then
  for candidate in code code-insiders codium; do
    if command -v "$candidate" >/dev/null 2>&1; then CLI="$candidate"; break; fi
  done
fi
if [ -z "$CLI" ]; then
  echo "Packaged $OUT, but no VS Code CLI was found." >&2
  echo "Set VSCODE_CLI, or install it with: code --install-extension $OUT --force" >&2
  exit 1
fi

"$CLI" --install-extension "$OUT" --force
rm -f "$OUT"
echo "Installed codegroups.codegroups. Reload VS Code (Developer: Reload Window)."
