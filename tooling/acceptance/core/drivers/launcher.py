from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class ObservedNativeTermination:
    """The retained native application confirmed exit; no exit code is exposed."""

    process_id: int

    def __post_init__(self) -> None:
        if type(self.process_id) is not int or self.process_id <= 0:
            raise ValueError("observed native termination requires the original process PID")


@dataclass(frozen=True)
class AppLaunchMetadata:
    webdriver_host: str
    webdriver_port: int
    gateway_port: int
    profile: str
    storage_root: str
    process_id: int | None = None
    log_path: Path | None = None
    application_identity: dict | None = None


class AppLauncher(ABC):
    @property
    @abstractmethod
    def metadata(self) -> AppLaunchMetadata:
        ...

    @abstractmethod
    def start(self) -> AppLaunchMetadata:
        ...

    @abstractmethod
    def stop(self, *, preserve_state: bool = False) -> None:
        ...

    @abstractmethod
    def is_alive(self) -> bool:
        ...
