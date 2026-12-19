"""Vendor-agnostic SPICE model fetcher: the agent searches, this tool verifies.

Design contract (decided 2026-12-18): the *agent* performs web discovery (its
WebSearch tool) and passes candidate URLs here. This tool never trusts a
candidate — every download is accepted or rejected purely by content sniffing:
plain-text SPICE (.SUBCKT/.MODEL), correct part mention, no HTML, no PDF, no
encrypted models (PSpice, Cadence and LTspice encrypted headers all count).
Archive members are content-verified individually; a zip is accepted only when
at least one member is plain-text SPICE. Wrong content is discarded and the
next candidate is tried.
If nothing passes, the result is an honest MODEL_NOT_PUBLISHED with the full
trial record — never a wrong file.
"""

from __future__ import annotations

import hashlib
import io
import re
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

from .status import AcquisitionStatus, FetchResult, ReasonCode

MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024
MAX_ARCHIVE_MEMBERS = 100
MODEL_EXTENSIONS = {".lib", ".cir", ".sub", ".mod", ".sp", ".spi"}
ENCRYPTION_MARKERS = (
    "*SEC.5",                  # PSpice encrypted section marker
    ".ENCRYPT",                # generic SPICE encryption directive
    "ENCRYPTED_PSPICE",        # PSpice encrypted model header
    "$ENCRYPTED_LIB",          # Cadence/PSpice encrypted library, e.g. "**$ENCRYPTED_LIB"
    "$CDNENCSTART",            # Cadence ciphertext block start, e.g. "$CDNENCSTART_ADV2"
    "LTSPICE ENCRYPTED FILE",  # LTspice encrypted library header
)
_LOGIN_PHRASES = ("sign in to download", "log in to download", "login to download",
                  "register to download")
_URL_RE = re.compile(r"^https?://", re.IGNORECASE)


def _fetch(url: str, timeout: float = 30.0) -> tuple[bytes, str]:
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (X11; Linux x86_64)"})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return (response.read(MAX_DOWNLOAD_BYTES + 1)[:MAX_DOWNLOAD_BYTES],
                response.headers.get("Content-Type", ""))


def content_gate(raw: bytes, part_number: str) -> tuple[bool, ReasonCode, str]:
    """Accept or reject download bytes on content alone."""
    if raw[:5] == b"%PDF-":
        return False, ReasonCode.NOT_SPICE_CONTENT, ""
    try:
        text = raw.decode("utf-8", errors="replace")
    except Exception:
        return False, ReasonCode.INVALID_DOWNLOAD, ""
    upper = text.upper()
    if any(marker in upper for marker in ENCRYPTION_MARKERS):
        return False, ReasonCode.ENCRYPTED_MODEL_UNSUPPORTED, text
    if any(phrase in text.lower()[:4000] for phrase in _LOGIN_PHRASES):
        return False, ReasonCode.LOGIN_REQUIRED, text
    looks_html = "<!doctype html" in text[:200].lower() or "<html" in text[:200].lower()
    has_spice = (".SUBCKT" in upper) or (".MODEL" in upper)
    if looks_html or not has_spice:
        return False, ReasonCode.NOT_SPICE_CONTENT, text
    if part_number and part_number.upper() not in upper:
        return False, ReasonCode.PART_NOT_FOUND, text
    return True, ReasonCode.MODEL_NOT_PUBLISHED, text


class GenericSpiceFetcher:
    """Download-and-verify SPICE models from agent-supplied candidate URLs."""

    def __init__(self, output_root: Path | str, fetcher=None):
        self.output_root = Path(output_root)
        self._fetch = fetcher or _fetch

    def fetch_from_urls(self, part_number: str, candidate_urls: list[str]) -> FetchResult:
        part = part_number.strip()
        urls = [u.strip() for u in candidate_urls if _URL_RE.match(u or "")]
        if not urls:
            return FetchResult(status=AcquisitionStatus.UNAVAILABLE, part_number=part,
                               reason_code=ReasonCode.NO_CANDIDATES_PROVIDED,
                               reason="Provide at least one candidate URL (agent WebSearch output).")
        tried: list[dict] = []
        for url in urls[:10]:
            try:
                raw, content_type = self._fetch(url)
            except urllib.error.HTTPError as exc:
                tried.append({"url": url, "outcome": f"http_{exc.code}"})
                continue
            except (urllib.error.URLError, TimeoutError, OSError, ValueError) as exc:
                tried.append({"url": url, "outcome": f"network_error: {exc}"})
                continue

            if raw[:2] == b"PK" or url.lower().endswith(".zip"):
                accepted = self._try_archive(url, part, raw, tried)
                if accepted:
                    return accepted
                continue

            accept, reason, _text = content_gate(raw, part)
            if accept:
                return self._save(url, part, raw)
            tried.append({"url": url, "outcome": reason.value,
                          "content_type": content_type})

        reason_code = ReasonCode.MODEL_NOT_PUBLISHED
        detail = "No candidate passed content verification."
        if any("LOGIN_REQUIRED" == t.get("outcome") for t in tried):
            reason_code = ReasonCode.LOGIN_REQUIRED
            detail = "Candidates exist but require a login; manual download URL(s) recorded."
        if any("ENCRYPTED" in str(t.get("outcome")) for t in tried):
            reason_code = ReasonCode.ENCRYPTED_MODEL_UNSUPPORTED
            detail = "Model found but encrypted; not readable by ngspice."
        return FetchResult(status=AcquisitionStatus.UNAVAILABLE, part_number=part,
                           reason_code=reason_code, reason=detail, candidates_tried=tried)

    # -- helpers ---------------------------------------------------------
    def _try_archive(self, url: str, part: str, raw: bytes, tried: list[dict]) -> FetchResult | None:
        try:
            with zipfile.ZipFile(io.BytesIO(raw)) as archive:
                members = [m for m in archive.namelist()
                           if Path(m).suffix.lower() in MODEL_EXTENSIONS][:MAX_ARCHIVE_MEMBERS]
                if not members:
                    tried.append({"url": url, "outcome": "archive_without_spice_members"})
                    return None
                outcomes: list[str] = []
                for member in members:
                    accept, reason, _text = content_gate(archive.read(member), part)
                    if accept:
                        # At least one plain-text SPICE member: save whole archive.
                        return self._save(url, part, raw)
                    outcomes.append(reason.value)
        except zipfile.BadZipFile:
            tried.append({"url": url, "outcome": "bad_zip"})
            return None
        outcome = "archive_without_spice_members"
        if any("ENCRYPTED" in value for value in outcomes):
            outcome = ReasonCode.ENCRYPTED_MODEL_UNSUPPORTED.value
        elif outcomes:
            outcome = outcomes[0]
        tried.append({"url": url, "outcome": outcome})
        return None

    def _save(self, url: str, part: str, raw: bytes) -> FetchResult:
        name = Path(url).name or "model_download"
        target = self.output_root / part / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(raw)
        digest = hashlib.sha256(raw).hexdigest()
        return FetchResult(status=AcquisitionStatus.DOWNLOADED, part_number=part,
                           download_url=url, files=[str(target)],
                           sha256={str(target): digest})
