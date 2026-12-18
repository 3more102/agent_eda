"""onsemi-first discovery, download, and validation without Hermes dependencies.

onsemi publishes text SPICE collateral at stable direct URLs:
    https://www.onsemi.com/pub/Collateral/<PART>.LIB
Verified live 2026-12-18 with 2N7002 (200, real MOSFET model text). Known
onsemi edge behaviour learned from live probing: wrong collateral names return
HTTP 200 with an HTML fallback page, so status codes can never be trusted —
every candidate is decided by content sniffing only.
"""

from __future__ import annotations

import hashlib
import re
import shutil
import urllib.error
import urllib.request
import zipfile
from dataclasses import dataclass
from pathlib import Path

from .status import AcquisitionResult, AcquisitionStatus, ReasonCode

ONSEMI_HOSTS = {"onsemi.com", "www.onsemi.com"}
MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024
MODEL_EXTENSIONS = {".lib", ".cir", ".sub", ".mod", ".sp", ".spi"}
ENCRYPTION_MARKERS = ("*SEC.5", ".ENCRYPT", "ENCRYPTED_PSPICE")
SUPPORTED_ASSETS = {"spice", "pspice"}

_PART_SANITIZE_RE = re.compile(r"[^A-Za-z0-9\-]")
_COLLATERAL_PATTERNS = (
    "https://www.onsemi.com/pub/Collateral/{part}.LIB",
    "https://www.onsemi.com/pub/Collateral/{part}.LIB.zip",
    "https://www.onsemi.com/pub/Collateral/{part}.SPICE",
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


def content_gate(raw: bytes, part_number: str) -> tuple[bool, str, str]:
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


def _variant_candidates(part_number: str) -> list[str]:
    base = _PART_SANITIZE_RE.sub("", part_number).upper()
    candidates = [base]
    if base.endswith("G"):  # onsemi orderable suffix (2N7002LT1G -> 2N7002LT1)
        candidates.append(base[:-1])
    return candidates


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
            for pattern in _COLLATERAL_PATTERNS:
                url = pattern.format(part=variant)
                try:
                    response = self.fetcher(url)
                except urllib.error.HTTPError as exc:
                    tried.append({"url": url, "outcome": f"http_{exc.code}"})
                    continue
                except (urllib.error.URLError, TimeoutError, OSError, ValueError) as exc:
                    tried.append({"url": url, "outcome": f"network_error: {exc}"})
                    continue

                accept, reason, _text = content_gate(response.body, variant)
                if accept:
                    files = self._save(url, variant, response.body)
                    if response.url.lower().endswith(".zip") or response.body[:2] == b"PK":
                        extracted = self._extract_zip_files(response.body, out_dir=files.parent)
                        files_list = [str(p) for p in extracted]
                    else:
                        files_list = [str(files)]
                    return AcquisitionResult(
                        status=AcquisitionStatus.DOWNLOADED,
                        part_number=part,
                        asset_type=asset,
                        source_url=product_url,
                        download_url=url,
                        files=files_list,
                        sha256={f: self._sha256(f) for f in files_list},
                        model_resources=[{
                            "title": f"onsemi SPICE collateral {variant}",
                            "download_url": url,
                            "files": files_list,
                        }],
                        exact_part_model_found=True,
                    )
                tried.append({"url": url, "outcome": reason.value if hasattr(reason, "value") else str(reason)})

        reason_code = ReasonCode.MODEL_NOT_PUBLISHED
        detail = "No onsemi SPICE collateral accepted by content verification."
        if any("ENCRYPTED" in str(t.get("outcome", "")) for t in tried):
            reason_code = ReasonCode.ENCRYPTED_MODEL_UNSUPPORTED
            detail = "Collateral found but encrypted; not readable by ngspice."
        return self._result(AcquisitionStatus.UNAVAILABLE, part, asset, reason_code, detail, product_url)

    # -- helpers ---------------------------------------------------------
    def _save(self, url: str, variant: str, body: bytes) -> Path:
        target = self.output_root / variant / Path(url).name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(body)
        return target

    def _extract_zip_files(self, body: bytes, out_dir: Path) -> list[Path]:
        import io, tempfile
        extracted: list[Path] = []
        with tempfile.TemporaryDirectory():
            with zipfile.ZipFile(io.BytesIO(body)) as archive:
                members = [m for m in archive.namelist()
                           if Path(m).suffix.lower() in MODEL_EXTENSIONS][:100]
                for member in members:
                    raw = archive.read(member)
                    accept, _reason, _ = content_gate(raw, "")
                    if not accept:
                        continue
                    dest = out_dir / "extracted" / Path(member).name
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    dest.write_bytes(raw)
                    extracted.append(dest)
        return extracted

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
