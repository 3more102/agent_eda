"""Content-verification contracts for the onsemi and generic SPICE model acquirers."""

import hashlib
import io
import zipfile

import pytest

from tools.mode_acquisation.generic_model_acquirer.service import (
    GenericSpiceFetcher,
    content_gate as generic_content_gate,
)
from tools.mode_acquisation.generic_model_acquirer.status import (
    AcquisitionStatus as GenericStatus,
    ReasonCode as GenericReasonCode,
)
from tools.mode_acquisation.onsemi_model_acquirer.service import (
    HttpResponse,
    OnsemiModelAcquirer,
    content_gate as onsemi_content_gate,
)
from tools.mode_acquisation.onsemi_model_acquirer.status import (
    AcquisitionStatus as OnsemiStatus,
    ReasonCode as OnsemiReasonCode,
)

HTML_FALLBACK = b"<!doctype html><html><body>not found</body></html>"


def _zip_bytes(members: dict[str, bytes]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, raw in members.items():
            archive.writestr(name, raw)
    return buf.getvalue()


def _onsemi_fetcher(responses: dict[str, bytes]):
    def fetch(url: str) -> HttpResponse:
        body = responses.get(url)
        if body is None:
            return HttpResponse(200, url, HTML_FALLBACK, "text/html")
        content_type = "application/zip" if body[:2] == b"PK" else "text/plain"
        return HttpResponse(200, url, body, content_type)
    return fetch


def _generic_fetcher(responses: dict[str, bytes]):
    def fetch(url: str):
        body = responses.get(url)
        if body is None:
            return HTML_FALLBACK, "text/html"
        content_type = "application/zip" if body[:2] == b"PK" else "text/plain"
        return body, content_type
    return fetch


def test_onsemi_acquire_finds_model_catalogue_zip(tmp_path):
    model = b"* PSpice\r\n.SUBCKT NCP1252A FB BO CS RT GND SS Vcc_int DRV\r\n.ENDS\r\n"
    archive = _zip_bytes({"Spice model/ncp1252.lib": model})
    url = "https://www.onsemi.com/download/models/zip/ncp1252%20spice%20model.zip"
    acquirer = OnsemiModelAcquirer(tmp_path, fetcher=_onsemi_fetcher({url: archive}))

    result = acquirer.acquire("NCP1252")

    assert result.status == OnsemiStatus.DOWNLOADED
    assert result.download_url == url
    assert result.exact_part_model_found is True
    saved_names = [path.replace("\\", "/") for path in result.files]
    assert any(name.endswith("ncp1252 spice model.zip") for name in saved_names)
    extracted = [path for path in result.files if path.endswith("ncp1252.lib")]
    assert len(extracted) == 1
    with open(extracted[0], "rb") as handle:
        assert handle.read() == model
    assert result.sha256[extracted[0]] == hashlib.sha256(model).hexdigest()


def test_onsemi_acquire_still_finds_collateral_lib(tmp_path):
    plain = b"** Product Name: 2N7002\r\n.SUBCKT F2N7002 20 10 30\r\n.ENDS\r\n"
    url = "https://www.onsemi.com/pub/Collateral/2N7002.LIB"
    acquirer = OnsemiModelAcquirer(tmp_path, fetcher=_onsemi_fetcher({url: plain}))

    result = acquirer.acquire("2N7002")

    assert result.status == OnsemiStatus.DOWNLOADED
    assert result.download_url == url
    assert [path.rsplit("/", 1)[-1].rsplit("\\", 1)[-1] for path in result.files] == ["2N7002.LIB"]


def test_onsemi_acquire_reports_encrypted_zip(tmp_path):
    encrypted = (
        b"**$ENCRYPTED_LIB\r\n**$INTERFACE\r\n"
        b".SUBCKT NCV8164AMTW120TAG IN EN GND OUT SNS PG\r\n"
        b"$CDNENCSTART_ADV2\r\n0011aabbccddeeff\r\n"
    )
    archive = _zip_bytes({"NCV8164_encrypted.LIB": encrypted})
    url = "https://www.onsemi.com/download/models/zip/ncv8164%20spice%20model.zip"
    acquirer = OnsemiModelAcquirer(tmp_path, fetcher=_onsemi_fetcher({url: archive}))

    result = acquirer.acquire("NCV8164")

    assert result.status == OnsemiStatus.UNAVAILABLE
    assert result.reason_code == OnsemiReasonCode.ENCRYPTED_MODEL_UNSUPPORTED
    assert result.files == []
    assert not any(tmp_path.rglob("*.LIB"))


@pytest.mark.parametrize("header", [
    "*SEC.5",
    ".ENCRYPT",
    "ENCRYPTED_PSPICE",
    "**$ENCRYPTED_LIB",
    "$CDNENCSTART_ADV2",
    "* LTspice Encrypted File",
])
def test_content_gate_detects_encrypted_models(header):
    body = f"{header}\n.SUBCKT NCP1117_33X 1 2 3\n.ENDS\n".encode()

    for gate in (onsemi_content_gate, generic_content_gate):
        accept, reason, _text = gate(body, "NCP1117")
        assert not accept
        assert reason.value == "ENCRYPTED_MODEL_UNSUPPORTED"


def test_content_gate_accepts_plaintext_model():
    body = b"* plain\n.SUBCKT NCP1117_33X 1 2 3\n.ENDS\n"

    for gate in (onsemi_content_gate, generic_content_gate):
        accept, _reason, _text = gate(body, "NCP1117")
        assert accept


def test_generic_fetcher_rejects_encrypted_archive_members(tmp_path):
    encrypted = (
        b"**$ENCRYPTED_LIB\r\n.SUBCKT NCV8164AMTW120TAG IN EN GND OUT SNS PG\r\n"
        b"$CDNENCSTART_ADV2\r\n0011aabbccddeeff\r\n"
    )
    archive = _zip_bytes({"NCV8164_encrypted.LIB": encrypted})
    url = "https://www.onsemi.com/download/models/zip/ncv8164%20spice%20model.zip"
    out = tmp_path / "out"
    fetcher = GenericSpiceFetcher(out, fetcher=_generic_fetcher({url: archive}))

    result = fetcher.fetch_from_urls("NCV8164", [url])

    assert result.status == GenericStatus.UNAVAILABLE
    assert result.reason_code == GenericReasonCode.ENCRYPTED_MODEL_UNSUPPORTED
    assert list(out.rglob("*")) == []


def test_generic_fetcher_accepts_plaintext_archive_member(tmp_path):
    model = b"* PSpice\n.SUBCKT NCP1252A FB BO CS RT GND SS Vcc_int DRV\n.ENDS\n"
    archive = _zip_bytes({"Spice model/ncp1252.lib": model})
    url = "https://www.onsemi.com/download/models/zip/ncp1252%20spice%20model.zip"
    fetcher = GenericSpiceFetcher(tmp_path, fetcher=_generic_fetcher({url: archive}))

    result = fetcher.fetch_from_urls("NCP1252", [url])

    assert result.status == GenericStatus.DOWNLOADED
    assert len(result.files) == 1
    with open(result.files[0], "rb") as handle:
        assert handle.read() == archive
    assert result.sha256[result.files[0]] == hashlib.sha256(archive).hexdigest()
