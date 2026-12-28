"""Installs the Herdr layout and mod. Only files named "nug" are ever touched."""
import json
import os
import shutil
from pathlib import Path

from . import config
from .adapters import ADAPTERS_DIR
from .errors import NugError

SOURCE = config.REPO_ROOT / "herdr"


def herdr_home() -> Path:
    return Path(os.environ.get("HERDR_APP_HOME") or "~/.config/herdr-app").expanduser()


def install() -> dict:
    target = herdr_home()
    if not target.is_dir():
        raise NugError(f"{target} tidak ada. Buka aplikasi Herdr sekali dulu.")
    mod, layout = target / "mods" / "nug", target / "layouts" / "nug.json"
    if mod.exists() and not _is_ours(mod):
        raise NugError(f"{mod} sudah ada dan bukan milik nug-harness.")
    custom_home = os.environ.get("NUG_HOME")
    icons = {f"agent-{icon.parent.name}.svg": icon for icon in sorted(ADAPTERS_DIR.glob("*/icon.svg"))}
    settings = (f"// Written by nug panel install.\nexport const NUG = {json.dumps(str(config.NUG_BIN))};\n"
                f"export const NUG_HOME = {json.dumps(custom_home)};\n"
                f"export const AGENT_ICONS = {json.dumps([icon.parent.name for icon in icons.values()])};\n")
    (mod / "icons").mkdir(parents=True, exist_ok=True)
    # "herdr-app check" leaves generated type files beside the sources.
    sources = [*sorted((SOURCE / "mods" / "nug").glob("*.js")), SOURCE / "mods" / "nug" / "mod.json"]
    files = {source.name: settings if source.name == "config.js" else source.read_text() for source in sources}
    for name, source in {**{icon.name: icon for icon in (SOURCE / "mods" / "nug" / "icons").iterdir()}, **icons}.items():
        files[f"icons/{name}"] = source.read_text()
    for name, text in files.items():
        if not (mod / name).exists() or (mod / name).read_text() != text:
            config.write_atomic(mod / name, text)
    wanted, backup = (SOURCE / "layouts" / "nug.json").read_text(), None
    if layout.exists() and layout.read_text() != wanted:
        backup = layout.with_name("nug.json.old")
        shutil.copyfile(layout, backup)
    config.write_atomic(layout, wanted)
    # The panel watches this folder; it must exist before the first change.
    (config.home() / "signal").mkdir(parents=True, exist_ok=True)
    return {"mod": mod, "layout": layout, "backup": backup}


def _is_ours(mod: Path) -> bool:
    try:
        return json.loads((mod / "mod.json").read_text()).get("title") == "nug-harness"
    except (OSError, ValueError):
        return False
