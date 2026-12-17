#!/usr/bin/env python3
"""Backup der freien Lucky-Star-Plaetze fuer die PadelLiga.

Laeuft als Claude-Cloud-Aufgabe von 7 bis 17 Uhr alle zwei Stunden (jeweils um :10).
Nur wenn der oeffentliche Status der Liga eine gestoerte Live-Abfrage meldet, liest das
Skript die freien Zeiten der naechsten 14 Tage bei Playtomic und veroeffentlicht sie als
`lucky-star-backup.json` auf dem eigenen Branch `lucky-star-backup`. Platzraster und
Statusseite lesen die Datei direkt von GitHub, aber nur bei gestoerter Live-Abfrage und
solange sie gueltig ist. Laeuft die Live-Abfrage wieder, entfernt das Skript nur
vergangene Tage aus der Datei; scheitert der eigene Abruf, wird die Datei zusaetzlich
sofort ungueltig. Der Branch `main`, die Arbeitskopie und die Website-Bereitstellung
bleiben unberuehrt.

Gespeichert werden nur Abrufzeitpunkt, Gueltigkeit, je Tag und Platzkennung die
Berliner Startzeiten (keine Preise) und unter `coverage` die gueltigen Backup-Zeitraeume
der letzten 90 Tage, aus denen die Statusseite ihren gelben Verlauf bildet. Nur Python-Standardbibliothek.

    python3 -B tools/lucky-star-backup.py                       # normaler Lauf der Cloud-Aufgabe
    python3 -B tools/lucky-star-backup.py --force --output X    # lokaler Test: ohne Uhrzeitpruefung, nur Datei X schreiben
"""
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

TZ = ZoneInfo("Europe/Berlin")
ROOT = Path(__file__).resolve().parent.parent
BRANCH = "lucky-star-backup"
FILE_NAME = "lucky-star-backup.json"
# Oeffentliche Statusabfrage der Liga (Angaben wie in data/supabase-config.js); nur lesend.
STATUS_URL = "https://ufpaeluwcqynzudhmrro.supabase.co/rest/v1/rpc/get_public_service_status"
PUBLISHABLE_KEY = "sb_publishable_hJ7yeyd5UjycA2v421J7qg_8GD4jqpM"
TENANT_ID = "a8db215f-b515-443c-b4f6-83a4abc046e4"  # Lucky Star Padel
DAYS = 14
HISTORY_DAYS = 90
# Die Cloud-Zeitplaene laufen in UTC; massgeblich sind diese Berliner Stunden.
RUN_HOURS = [7, 9, 11, 13, 15, 17]
RUN_MINUTE = 10
GRACE = timedelta(minutes=30)
# Browser-Anfrageprofil wie supabase/functions/court-availability/request-headers.ts;
# nackte Serverabrufe weist Playtomic mit 403 ab.
PLAYTOMIC_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:145.0) Gecko/20100101 Firefox/145.0",
    "Sec-Fetch-Dest": "empty",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Site": "same-origin",
}


def get(url, headers, attempts=2):
    request = urllib.request.Request(url, headers=headers)
    for attempt in range(attempts):
        try:
            with urllib.request.urlopen(request, timeout=20) as response:
                return response.read().decode("utf-8")
        except (TimeoutError, urllib.error.URLError):
            if attempt == attempts - 1:
                raise
            time.sleep(5)


def live_state():
    request = urllib.request.Request(STATUS_URL, data=b"{}", method="POST",
                                     headers={"Content-Type": "application/json", "apikey": PUBLISHABLE_KEY})
    with urllib.request.urlopen(request, timeout=30) as response:
        status = json.loads(response.read().decode("utf-8"))
    for service in status.get("services") or []:
        if service.get("id") == "court_availability":
            return service.get("state")
    return "unknown"


def valid_until(now):
    """Bis zum naechsten geplanten Lauf plus 30 Minuten, nachts also bis 7:40 Uhr."""
    for offset in range(3):
        day = (now + timedelta(days=offset)).date()
        for hour in RUN_HOURS:
            run = datetime(day.year, day.month, day.day, hour, RUN_MINUTE, tzinfo=TZ)
            if run > now + timedelta(minutes=5):  # ein leicht verfruehter Lauf zaehlt als dieser Lauf
                return run + GRACE
    raise RuntimeError("Kein naechster Lauf")


def free_slots(raw, day, now):
    """Wie die Liga: nur 60-Minuten-Slots, die am Berliner Tag beginnen und noch nicht vorbei sind.

    Ergebnis je Platzkennung die Berliner Startzeiten, zum Beispiel {"<court>": ["07:00", "07:30"]}.
    """
    if not isinstance(raw, list):
        raise ValueError("Unerwartetes Format")
    courts = {}
    for row in raw:
        for slot in row["slots"]:
            if slot["duration"] != 60:
                continue
            # Playtomic liefert start_date + start_time in UTC.
            start = datetime.fromisoformat(f'{row["start_date"]}T{slot["start_time"]}').replace(tzinfo=timezone.utc)
            local = start.astimezone(TZ)
            if local.date().isoformat() != day or start <= now:
                continue
            courts.setdefault(row["resource_id"], set()).add(local.strftime("%H:%M"))
    return {court: sorted(times) for court, times in sorted(courts.items())}


def git(*args, data=None, env=None):
    result = subprocess.run(["git", *args], cwd=ROOT, input=data, capture_output=True,
                            env={**os.environ, **(env or {})})
    if result.returncode != 0:
        raise RuntimeError(f"git {args[0]} fehlgeschlagen: {result.stderr.decode('utf-8', 'replace').strip()}")
    return result.stdout.decode("utf-8").strip()


REMOTE = f"refs/remotes/origin/{BRANCH}"


def read_branch():
    """Aktueller Inhalt der Datei auf dem Backup-Branch (None ohne Branch oder Datei)."""
    fetched = subprocess.run(["git", "fetch", "--quiet", "origin", f"+refs/heads/{BRANCH}:{REMOTE}"],
                             cwd=ROOT, capture_output=True)
    if fetched.returncode != 0:
        return None
    shown = subprocess.run(["git", "show", f"{REMOTE}:{FILE_NAME}"], cwd=ROOT, capture_output=True)
    return shown.stdout.decode("utf-8") if shown.returncode == 0 else None


def publish(content, message):
    """Setzt die Datei auf dem Backup-Branch (None entfernt sie), ohne Arbeitskopie oder main zu veraendern.

    Erwartet einen vorherigen read_branch()-Aufruf, der den Stand des Branches geholt hat.
    """
    exists = subprocess.run(["git", "rev-parse", "--verify", "--quiet", REMOTE], cwd=ROOT,
                            capture_output=True).returncode == 0
    if content is None:
        tree = git("mktree", data=b"")
    else:
        blob = git("hash-object", "-w", "--stdin", data=content.encode("utf-8"))
        tree = git("mktree", data=f"100644 blob {blob}\t{FILE_NAME}\n".encode("utf-8"))
    identity = {"GIT_AUTHOR_NAME": "PadelLiga Backup", "GIT_AUTHOR_EMAIL": "backup@padelliga.invalid",
                "GIT_COMMITTER_NAME": "PadelLiga Backup", "GIT_COMMITTER_EMAIL": "backup@padelliga.invalid"}
    parents = ["-p", git("rev-parse", REMOTE)] if exists else []
    commit = git("commit-tree", tree, *parents, "-m", message, env=identity)
    git("push", "--quiet", "origin", f"{commit}:refs/heads/{BRANCH}")
    return "entfernt" if content is None else "veroeffentlicht"


def utc(value):
    return value.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def serialize(backup):
    return json.dumps(backup, ensure_ascii=False, separators=(",", ":")) + "\n"


def parse(current):
    try:
        backup = json.loads(current) if current else None
    except ValueError:
        return None
    return backup if isinstance(backup, dict) else None


def coverage(backup, now):
    """Backup-Zeitraeume der letzten 90 Tage, aelteste zuerst; die Statusseite faerbt sie gelb statt rot."""
    if not backup:
        return []
    spans = backup.get("coverage")
    if not isinstance(spans, list):  # Dateien ohne Verlauf: der aktuelle Gueltigkeitszeitraum
        spans = [{"start": backup.get("fetchedAt"), "end": backup.get("validUntil")}]
    oldest = utc(now - timedelta(days=HISTORY_DAYS))
    clean = [{"start": span["start"], "end": span["end"]} for span in spans
             if isinstance(span, dict) and isinstance(span.get("start"), str) and isinstance(span.get("end"), str)
             and span["start"] < span["end"] and span["end"] >= oldest]
    return sorted(clean, key=lambda span: span["start"])


def kept(previous, now, invalidate):
    """Vorhandenes Backup ohne vergangene Tage; bei invalidate sofort ungueltig. None, wenn nichts bleibt."""
    if not previous:
        return None
    today = now.date().isoformat()
    days = previous.get("days") if isinstance(previous.get("days"), dict) else {}
    backup = {**previous, "days": {day: courts for day, courts in sorted(days.items()) if day >= today},
              "coverage": coverage(previous, now)}
    if invalidate:
        stop = utc(now)
        if backup.get("validUntil", "") > stop:
            backup["validUntil"] = stop
        for span in backup["coverage"]:
            span["end"] = min(span["end"], stop)
        backup["coverage"] = [span for span in backup["coverage"] if span["start"] < span["end"]]
    if not backup["days"] and not backup["coverage"]:
        return None
    return backup


def main(argv):
    now = datetime.now(TZ)
    stamp = f"{now:%d.%m.%Y %H:%M}"
    output = Path(argv[argv.index("--output") + 1]) if "--output" in argv else None
    if "--force" not in argv and now.hour not in RUN_HOURS:
        print(f"{stamp}: ausserhalb der Laufzeiten, nichts zu tun.")
        return 0

    if output:
        current = output.read_text(encoding="utf-8") if output.exists() else None
    else:
        current = read_branch()
    previous = parse(current)

    def store(backup, message):
        content = serialize(backup) if backup else None
        if content == current:
            return "unveraendert"
        if output:
            if content is None:
                output.unlink(missing_ok=True)
            else:
                output.write_text(content, encoding="utf-8")
            return "lokal geschrieben" if content else "lokal entfernt"
        return publish(content, message)

    state = live_state()
    if state != "outage":
        # Die Liga nutzt die Datei nur bei gestoerter Live-Abfrage; vergangene Tage fallen trotzdem weg.
        result = store(kept(previous, now, invalidate=False), f"Backup ohne vergangene Tage {stamp}")
        print(f"{stamp}: Live-Abfrage {state}, kein Playtomic-Abruf. Backup-Datei {result}.")
        return 0

    days = {}
    try:
        for offset in range(DAYS):
            day = (now + timedelta(days=offset)).date().isoformat()
            raw = json.loads(get(
                f"https://playtomic.com/api/clubs/availability?tenant_id={TENANT_ID}&date={day}&sport_id=PADEL",
                PLAYTOMIC_HEADERS))
            days[day] = free_slots(raw, day, now)
    except Exception as error:  # noqa: BLE001 - ein gescheiterter Abruf macht das alte Backup sofort ungueltig
        detail = f"HTTP {error.code}" if isinstance(error, urllib.error.HTTPError) else type(error).__name__
        result = store(kept(previous, now, invalidate=True), f"Backup ungueltig {stamp}")
        print(f"{stamp}: Live-Abfrage gestoert, Playtomic-Abruf gescheitert ({detail}). Backup-Datei {result}, nicht mehr gueltig.")
        return 1

    start, until = utc(now), utc(valid_until(now))
    spans = coverage(previous, now)
    if spans and spans[-1]["end"] >= start:  # lueckenlos weiter
        spans[-1]["end"] = max(spans[-1]["end"], until)
    else:
        spans.append({"start": start, "end": until})
    backup = {"club": "Lucky Star Padel", "fetchedAt": start, "validUntil": until, "days": days, "coverage": spans}
    total = sum(len(times) for courts in days.values() for times in courts.values())
    result = store(backup, f"Backup freie Plaetze {stamp}")
    print(f"{stamp}: Live-Abfrage gestoert, {len(days)} Tage mit {total} freien Stunden. Backup-Datei {result}.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
