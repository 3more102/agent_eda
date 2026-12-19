"""onsemi-first discovery, download, and validation without Hermes dependencies.

onsemi publishes text SPICE collateral at two stable public locations:

    https://www.onsemi.com/pub/Collateral/<PART>.LIB
    https://www.onsemi.com/download/models/zip/<part> spice model.zip
        (also "pspice model", "pspice models", "_ltspice_model")

and the model catalogue also serves ``download/models/lib/<orderable> (spice
model).lib``. The catalogue zips are only linked from product, block-diagram
and evaluation-board pages, so the acquirer probes the direct URL patterns
instead of scraping those pages.

Verified live 2026-12-19: 2N7002/BSS138 from Collateral; NCP1117, NCP1252,
NCV12711 and NCV8164 from the model catalogue. Known onsemi edge behaviour
learned from live probing: wrong collateral names return HTTP 200 with an
HTML fallback page, so status codes can never be trusted — every candidate is
decided by content sniffing only.
"""

from __future__ import annotations

import hashlib
import io
import re
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from dataclasses import dataclass
from pathlib import Path

from .status import AcquisitionResult, AcquisitionStatus, ReasonCode

ONSEMI_HOSTS = {"onsemi.com", "www.onsemi.com"}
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
SUPPORTED_ASSETS = {"spice", "pspice"}
_ZIP_MAGIC = b"PK"

_PART_SANITIZE_RE = re.compile(r"[^A-Za-z0-9\-]")
_COLLATERAL_PATTERNS = (
    "https://www.onsemi.com/pub/Collateral/{part}.LIB",
    "https://www.onsemi.com/pub/Collateral/{part}.LIB.zip",
    "https://www.onsemi.com/pub/Collateral/{part}.SPICE",
)
# Model-catalogue stems are lowercase series names with spaces.
_CATALOG_PATTERNS = (
    "https://www.onsemi.com/download/models/zip/{part} spice model.zip",
    "https://www.onsemi.com/download/models/zip/{part} pspice model.zip",
    "https://www.onsemi.com/download/models/zip/{part} pspice models.zip",
    "https://www.onsemi.com/download/models/zip/{part}_ltspice_model.zip",
    "https://www.onsemi.com/download/models/lib/{part} (spice model).lib",
    "https://www.onsemi.com/download/models/lib/{part} (pspice model).lib",
)


@dataclass(frozen=True)
class HttpResponse:
    status: int
    url: str
    body: bytes
    content_type: str = ""


def _fetch(url: str, timeout: float = 30.0) -> HttpResponse:
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (X11; Linux x86_64)"})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return HttpResponse(
            status=response.status,
            url=response.url,
            body=response.read(MAX_DOWNLOAD_BYTES + 1)[:MAX_DOWNLOAD_BYTES],
            content_type=response.headers.get("Content-Type", ""),
        )


def content_gate(raw: bytes, part_number: str) -> tuple[bool, ReasonCode, str]:
    """Decide download acceptance by content only. Returns (accept, reason_code, text)."""
    if raw[:5] == b"%PDF-":
        return False, ReasonCode.NOT_SPICE_CONTENT, ""
    try:
        text = raw.decode("utf-8", errors="replace")
    except Exception:
        return False, ReasonCode.INVALID_DOWNLOAD, ""
    upper = text.upper()
    if any(marker in upper for marker in ENCRYPTION_MARKERS):
        return False, ReasonCode.ENCRYPTED_MODEL_UNSUPPORTED, text
    has_spice = (".SUBCKT" in upper) or (".MODEL" in upper)
    looks_html = "<!doctype html" in text[:200].lower() or "<html" in text[:200].lower()
    if not has_spice or looks_html:
        return False, ReasonCode.NOT_SPICE_CONTENT, text
    if part_number.upper() not in upper:
        return False, ReasonCode.PART_NOT_FOUND, text
    return True, ReasonCode.MODEL_NOT_PUBLISHED, text  # accept; reason unused on success


def _zip_model_members(body: bytes, part_number: str) -> tuple[list[tuple[str, bytes]], ReasonCode | None]:
    """Content-verify archive members. Returns (accepted members, rejection reason)."""
    accepted: list[tuple[str, bytes]] = []
    rejected: list[ReasonCode] = []
    try:
        with zipfile.ZipFile(io.BytesIO(body)) as archive:
            members = [m for m in archive.namelist()
                       if Path(m).suffix.lower() in MODEL_EXTENSIONS][:MAX_ARCHIVE_MEMBERS]
            for member in members:
                raw = archive.read(member)
                ok, reason, _ = content_gate(raw, part_number)
                if ok:
                    accepted.append((member, raw))
                else:
                    rejected.append(reason)
    except zipfile.BadZipFile:
        return [], ReasonCode.NOT_SPICE_CONTENT
    if accepted:
        return accepted, None
    if any(reason == ReasonCode.ENCRYPTED_MODEL_UNSUPPORTED for reason in rejected):
        return [], ReasonCode.ENCRYPTED_MODEL_UNSUPPORTED
    return [], (rejected[0] if rejected else ReasonCode.NOT_SPICE_CONTENT)


def _variant_candidates(part_number: str) -> list[str]:
    base = _PART_SANITIZE_RE.sub("", part_number).upper()
    candidates = [base]
    if base.endswith("G"):  # onsemi orderable suffix (2N7002LT1G -> 2N7002LT1)
        candidates.append(base[:-1])
    return candidates


def _urls_for_variant(variant: str) -> list[str]:
    """Direct candidate URLs for one series stem (Collateral, then catalogue)."""
    urls = [pattern.format(part=variant) for pattern in _COLLATERAL_PATTERNS]
    urls += [urllib.parse.quote(pattern.format(part=variant.lower()), safe=":/()")
             for pattern in _CATALOG_PATTERNS]
    return urls


class OnsemiModelAcquirer:
    """Download public onsemi SPICE collateral for an exact part number."""

    def __init__(self, output_root: Path | str, fetcher=None):
        self.output_root = Path(output_root)
        self.fetcher = fetcher or _fetch

    def acquire(self, part_number: str, asset_type: str = "spice") -> AcquisitionResult:
        part = part_number.strip()
        asset = asset_type.strip().lower()
        product_url = f"https://www.onsemi.com/products?q={urllib.request.quote(part)}"
        if asset not in SUPPORTED_ASSETS:
            return self._result(AcquisitionStatus.UNAVAILABLE, part, asset,
                                ReasonCode.REQUESTED_FORMAT_NOT_AVAILABLE,
                                f"The standalone acquirer supports {sorted(SUPPORTED_ASSETS)} only.", product_url)

        tried: list[dict] = []
        for variant in _variant_candidates(part):
            for url in _urls_for_variant(variant):
                try:
                    response = self.fetcher(url)
                except urllib.error.HTTPError as exc:
                    tried.append({"url": url, "outcome": f"http_{exc.code}"})
                    continue
                except (urllib.error.URLError, TimeoutError, OSError, ValueError) as exc:
                    tried.append({"url": url, "outcome": f"network_error: {exc}"})
                    continue

                accepted = self._accept_response(url, variant, response, tried)
                if accepted is not None:
                    files_list, title = accepted
                    return AcquisitionResult(
                        status=AcquisitionStatus.DOWNLOADED,
                        part_number=part,
                        asset_type=asset,
                        source_url=product_url,
                        download_url=url,
                        files=files_list,
                        sha256={f: self._sha256(f) for f in files_list},
                        model_resources=[{
                            "title": title,
                            "download_url": url,
                            "files": files_list,
                        }],
                        exact_part_model_found=True,
                    )

        reason_code = ReasonCode.MODEL_NOT_PUBLISHED
        detail = "No onsemi SPICE collateral accepted by content verification."
        if any("ENCRYPTED" in str(t.get("outcome", "")) for t in tried):
            reason_code = ReasonCode.ENCRYPTED_MODEL_UNSUPPORTED
            detail = "Collateral found but encrypted; not readable by ngspice."
        return self._result(AcquisitionStatus.UNAVAILABLE, part, asset, reason_code, detail, product_url)

    # -- helpers ---------------------------------------------------------
    def _accept_response(self, url: str, variant: str, response, tried: list[dict]):
        """Content-verify one response; store and return (files, title) when accepted."""
        if response.body[:2] == _ZIP_MAGIC:
            members, reason = _zip_model_members(response.body, variant)
            if reason is not None:
                tried.append({"url": url, "outcome": reason.value})
                return None
            files_list = self._store_archive(url, variant, response.body, members)
            return files_list, f"onsemi model archive {variant}"

        accept, reason, _text = content_gate(response.body, variant)
        if not accept:
            tried.append({"url": url, "outcome": reason.value})
            return None
        files_list = [str(self._save(url, variant, response.body))]
        return files_list, f"onsemi SPICE collateral {variant}"

    def _save(self, url: str, variant: str, body: bytes) -> Path:
        name = Path(urllib.parse.unquote(url)).name or "model_download"
        target = self.output_root / variant / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(body)
        return target

    def _store_archive(self, url: str, variant: str, body: bytes,
                       members: list[tuple[str, bytes]]) -> list[str]:
        archive_path = self._save(url, variant, body)
        extracted_dir = archive_path.parent / "extracted"
        extracted_dir.mkdir(parents=True, exist_ok=True)
        files_list = [str(archive_path)]
        for member, raw in members:
            dest = extracted_dir / Path(member).name
            dest.write_bytes(raw)
            files_list.append(str(dest))
        return files_list

    @staticmethod
    def _sha256(path: str) -> str:
        digest = hashlib.sha256()
        with open(path, "rb") as handle:
            for chunk in iter(lambda: handle.read(65536), b""):
                digest.update(chunk)
        return digest.hexdigest()

    def _result(self, status, part, asset, reason_code, reason, url) -> AcquisitionResult:
        return AcquisitionResult(
            status=status, part_number=part, asset_type=asset,
            reason_code=reason_code, reason=reason, source_url=url,
        )
