"""Decides which shell commands always need the user's approval, for any agent.

This matches text, so it catches ordinary commands, not a script that hides one.
Branch protection on the remote is still needed.
"""
import re
import shlex

from . import config

_GIT = r"\bgit\b[^;&|\n]*?\s"
RULES = [
    (re.compile(_GIT + r"push\b"), "push mengirim kode ke repo bersama"),
    (re.compile(_GIT + r"(commit|merge|rebase|cherry-pick|revert|am|tag)\b"), "perintah ini mengubah riwayat git"),
    (re.compile(_GIT + r"(reset|clean|restore|checkout|switch|stash)\b"), "perintah ini bisa membuang perubahan"),
    (re.compile(_GIT + r"(-c|--output|--ext-diff)\b"), "opsi git ini bisa menjalankan atau menulis hal lain"),
    (re.compile(r"\bgh\s+(?!\w+\s+(list|view|status|diff|checks)\b)"), "perintah ini bisa mengubah GitHub"),
    (re.compile(r"\b(npm|pnpm|yarn|bun|cargo|gem|twine|poetry|uv)\s+(\S+\s+)*?(publish|upload)\b"), "perintah ini menerbitkan paket"),
    (re.compile(r"(?<![\w/.-])deploy(?![\w/.-])|\b(vercel|netlify|wrangler|flyctl|fly|terraform|kubectl|helm|ansible-playbook)\b"), "perintah ini bisa menyentuh server"),
    (re.compile(r"\bdocker\b[^;&|\n]*\bpush\b"), "perintah ini mengunggah image"),
    (re.compile(r"(?<![\w/.-])migrat\w*|\bmigrate\b|\bdb:(push|drop|reset|seed)\b|\b(psql|mysql|mongosh|redis-cli)\b", re.I), "perintah ini bisa mengubah database"),
    (re.compile(r"\b(ssh|scp|rsync|sftp)\b"), "perintah ini mengakses komputer lain"),
    (re.compile(r"\b(hc|herdr-app)\s"), "perintah ini mengendalikan terminal lain"),
]


def reason_to_ask(command: str) -> str | None:
    if _is_plain_nug(command):
        return None
    return next((reason for pattern, reason in RULES if pattern.search(command)), None)


def _is_plain_nug(command: str) -> bool:
    """A single nug call: its quoted text may mention 'git push' without running it."""
    if any(mark in command for mark in ("`", "$", "\n", "\r")):
        return False
    lexer = shlex.shlex(command, posix=True, punctuation_chars=True)
    lexer.whitespace_split = True
    try:
        tokens = list(lexer)
    except ValueError:
        return False
    # shlex drops quotes, so an operator inside quotes also lands here; asking is the safe side.
    has_operator = any(token and set(token) <= set("();<>|&") for token in tokens)
    return bool(tokens) and tokens[0] == str(config.NUG_BIN) and not has_operator
