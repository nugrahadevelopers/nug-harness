"""Reads a trailing time such as 'besok 9', '2j', 'nanti sore' or 'jumat' from a note."""
import re
from datetime import datetime, timedelta

PARTS_OF_DAY = {"pagi": 8, "siang": 13, "sore": 16, "malam": 19}
DAYS = {"senin": 0, "selasa": 1, "rabu": 2, "kamis": 3, "jumat": 4, "sabtu": 5, "minggu": 6}
MORNING = 9

_CLOCK = r"(?:\s+(?:jam\s+)?(?P<hour>\d{1,2})(?:[:.](?P<minute>\d{2}))?)?"
_PART = rf"(?:\s+(?P<part>{'|'.join(PARTS_OF_DAY)}))?"
_DURATION = re.compile(r"(?:^|\s)(?P<count>\d{1,3})\s*(?P<unit>menit|mnt|m|jam|j|hari|h)$", re.I)
_LATER = re.compile(rf"(?:^|\s)nanti\s+(?P<part>{'|'.join(PARTS_OF_DAY)})$", re.I)
_DAY = re.compile(rf"(?:^|\s)(?P<day>besok|lusa|{'|'.join(DAYS)}){_CLOCK}{_PART}$", re.I)


def split(text: str, now: datetime) -> tuple[str, datetime | None]:
    """Return the note without its time, and when it should come back."""
    text = text.strip()
    for pattern, reader in ((_DURATION, _duration), (_LATER, _later), (_DAY, _day)):
        match = pattern.search(text)
        until = reader(match, now) if match else None
        rest = text[:match.start()].strip() if match else ""
        # "jumat" alone is a note, not a time for an empty note.
        if until and rest:
            return rest, until
    return text, None


def _duration(match, now):
    count, unit = int(match["count"]), match["unit"].lower()
    if unit in ("m", "mnt", "menit"):
        return now + timedelta(minutes=count)
    return now + (timedelta(days=count) if unit in ("h", "hari") else timedelta(hours=count))


def _later(match, now):
    until = _at(now, PARTS_OF_DAY[match["part"].lower()])
    return until if until > now else None


def _day(match, now):
    name, part = match["day"].lower(), (match["part"] or "").lower()
    hour = int(match["hour"]) if match["hour"] else PARTS_OF_DAY.get(part, MORNING)
    minute = int(match["minute"] or 0)
    if match["hour"] and part in ("siang", "sore", "malam") and hour < 12:
        hour += 12 if not (part == "siang" and hour >= 11) else 0
    if hour > 23 or minute > 59:
        return None
    if name in ("besok", "lusa"):
        days = 1 if name == "besok" else 2
    else:
        days = (DAYS[name] - now.weekday()) % 7 or 7
    return _at(now + timedelta(days=days), hour, minute)


def _at(day, hour, minute=0):
    return day.replace(hour=hour, minute=minute, second=0, microsecond=0)
