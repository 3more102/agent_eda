"""Result contract for the generic SPICE model fetcher (vendor-agnostic)."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from enum import StrEnum


class AcquisitionStatus(StrEnum):
    DOWNLOADED = "downloaded"
    UNAVAILABLE = "unavailable"
    ACCESS_REQUIRED = "access_required"
    ERROR = "error"


class ReasonCode(StrEnum):
    PART_NOT_FOUND = "PART_NOT_FOUND"
    MODEL_NOT_PUBLISHED = "MODEL_NOT_PUBLISHED"
    NOT_SPICE_CONTENT = "NOT_SPICE_CONTENT"
    ENCRYPTED_MODEL_UNSUPPORTED = "ENCRYPTED_MODEL_UNSUPPORTED"
    NO_CANDIDATES_PROVIDED = "NO_CANDIDATES_PROVIDED"
    LOGIN_REQUIRED = "LOGIN_REQUIRED"
    DOWNLOAD_BLOCKED = "DOWNLOAD_BLOCKED"
    NETWORK_ERROR = "NETWORK_ERROR"
    INVALID_DOWNLOAD = "INVALID_DOWNLOAD"


@dataclass
class FetchResult:
    status: AcquisitionStatus
    part_number: str
    reason_code: ReasonCode | None = None
    reason: str | None = None
    download_url: str | None = None
    files: list[str] = field(default_factory=list)
    sha256: dict[str, str] = field(default_factory=dict)
    candidates_tried: list[dict] = field(default_factory=list)

    def to_dict(self) -> dict:
        return asdict(self)
