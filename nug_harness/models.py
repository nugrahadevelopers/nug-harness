"""Choosing a model: which default applies, and matching a name the user typed."""
import json
import re
import time

from . import config
from .adapters import Adapter
from .errors import NugError

ROLES = ("coordinator", "worker")
CACHE_SECONDS = 24 * 60 * 60


def default_for(settings: dict, adapter: Adapter, role: str) -> str | None:
    """The settings win over the adapter's own default."""
    chosen = settings["agents"].get(adapter.name) or {}
    return chosen.get(f"{role}_model") or adapter.spec.get("default_model")


def available(adapter: Adapter, refresh: bool = False) -> dict:
    """Model id -> label. Empty when the agent cannot list its models."""
    cache = config.home() / "runtime" / f"models-{adapter.name}.json"
    if not refresh and cache.exists() and time.time() - cache.stat().st_mtime < CACHE_SECONDS:
        return json.loads(cache.read_text())
    found = adapter.list_models()
    if found:
        config.write_atomic(cache, json.dumps(found, indent=2))
    return found


def resolve(adapter: Adapter, wanted: str) -> str:
    """Accept an exact id or a few words such as 'hydrogen medium'."""
    models = available(adapter)
    matches = _match(models, wanted)
    if len(matches) != 1:
        models = available(adapter, refresh=True)
        matches = _match(models, wanted)
    if not models:
        return wanted  # the list is unavailable, e.g. offline; the agent checks the name itself
    if len(matches) == 1:
        return matches[0]
    if matches:
        raise NugError(f"Model '{wanted}' cocok dengan beberapa pilihan: {', '.join(matches)}.")
    raise NugError(f"Model '{wanted}' tidak ada di {adapter.name}. Lihat: nug models")


def _match(models: dict, wanted: str) -> list:
    if wanted in models:
        return [wanted]
    words = _words(wanted)
    # "gpt 6 luna high" is all of gpt-6-luna-high but only part of gpt-5.6-luna-high.
    exact = [name for name in models if words == _words(name)]
    if len(exact) == 1:
        return exact
    return [name for name, label in models.items() if words and words <= _words(f"{name} {label}")]


def _words(text: str) -> set:
    return set(re.findall(r"[a-z0-9]+", text.lower()))
