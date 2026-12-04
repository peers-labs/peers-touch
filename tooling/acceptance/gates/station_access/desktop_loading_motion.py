"""Pixel proof for the original Desktop Auth loading veil during native motion."""
from __future__ import annotations

import json
import threading
import time
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw

from tooling.acceptance.core import GateError


def loading_logo_bounds(image: Image.Image) -> tuple[int, int, int, int]:
    """Locate the original white icon tile in either loading theme."""
    channels = image.convert("RGB").split()
    mask = channels[0].point(lambda value: 255 if value > 250 else 0)
    for channel in channels[1:]:
        mask = ImageChops.multiply(mask, channel.point(lambda value: 255 if value > 250 else 0))
    # Native chrome and rounded transparent corners are outside the loading tile.
    mask.paste(0, (0, 0, image.width, 80))
    mask.paste(0, (0, image.height - 16, image.width, image.height))
    mask.paste(0, (0, 0, 16, image.height))
    mask.paste(0, (image.width - 16, 0, image.width, image.height))
    candidates = []
    for _ in range(32):
        remaining = mask.getbbox()
        if remaining is None:
            break
        y = remaining[1]
        row = mask.crop((0, y, image.width, y + 1)).getbbox()
        if row is None:
            raise GateError("Loading icon component has no visible pixels")
        before = mask.copy()
        ImageDraw.floodfill(mask, (row[0], y), 0)
        bounds = ImageChops.subtract(before, mask).getbbox()
        if bounds is not None:
            width, height = bounds[2] - bounds[0], bounds[3] - bounds[1]
            # The 96px original PNG has transparent margins around its 76px
            # tile. This rejects substitute text, stretched tiles and blankness.
            if 74 <= width <= 79 and 74 <= height <= 79:
                candidates.append(bounds)
    if len(candidates) != 1:
        raise GateError(f"Expected one original loading icon tile, found {len(candidates)}")
    return candidates[0]


def measure_loading_frame(image: Image.Image) -> dict[str, object]:
    bounds = loading_logo_bounds(image)
    center = ((bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2)
    image = image.convert("RGB")
    background = [
        image.getpixel((round(image.width * x), round(image.height * y)))
        for x, y in ((.1, .2), (.9, .2), (.1, .8), (.9, .8))
    ]
    spread = max(max(values) - min(values) for values in zip(*background))
    return {
        "size": [image.width, image.height],
        "logoBounds": list(bounds),
        "centerOffset": [center[0] - image.width / 2, center[1] - image.height / 2],
        "backgroundSpread": spread,
    }


def assert_loading_motion(frames: list[dict[str, object]], root: Path) -> dict[str, object]:
    if len(frames) < 3:
        raise GateError("Native loading motion needs at least three changing-size pixel frames")
    measurements = []
    rings = []
    for frame in frames:
        with Image.open(root / str(frame["file"])) as image:
            row = measure_loading_frame(image)
            bounds = row["logoBounds"]
            x, y = (bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2 + 74
            rings.append(image.convert("RGB").crop((round(x - 14), round(y - 14), round(x + 14), round(y + 14))))
        row.update({"file": frame["file"], "timeMs": frame["timeMs"]})
        if max(abs(value) for value in row["centerOffset"]) > 2:
            raise GateError(f"Native loading Logo drifted: {json.dumps(row)}")
        if row["backgroundSpread"] > 4:
            raise GateError(f"Native loading exposed a different background: {json.dumps(row)}")
        measurements.append(row)
    # Translation tolerance removes half-pixel native rounding as a source
    # of apparent animation. A frozen screenshot ring cannot pass this oracle.
    phase_change = max(min(
        sum(value > 20 for value in ImageChops.difference(
            rings[0], ImageChops.offset(ring, dx, dy),
        ).convert("L").getdata())
        for dx in (-1, 0, 1) for dy in (-1, 0, 1)
    ) for ring in rings[1:])
    if phase_change < 12:
        raise GateError(f"Native loading ring did not animate in painted pixels: {phase_change}")
    return {"status": "PASS", "pixelFrames": len(measurements), "measurements": measurements,
            "ringChangedPixels": phase_change}


class DesktopLoadingMotionCapture:
    """Observe only the supplied native process; never focus or move a window."""

    def __init__(self, process_id: int, output: Path, *, reduced_motion: bool = False, session=None) -> None:
        if process_id <= 0:
            raise GateError("Native loading pixel proof needs the bound Desktop PID")
        self.process_id = process_id
        self.output = output
        self.reduced_motion = reduced_motion
        self.session = session
        self.opaque_until_ms: float | None = None
        self.frames: list[dict[str, object]] = []
        self._stop = threading.Event()
        self._error: Exception | None = None
        self._thread: threading.Thread | None = None

    def __enter__(self) -> DesktopLoadingMotionCapture:
        import Quartz

        windows = [
            window for window in Quartz.CGWindowListCopyWindowInfo(
                Quartz.kCGWindowListOptionOnScreenOnly, Quartz.kCGNullWindowID,
            )
            if window.get(Quartz.kCGWindowOwnerPID) == self.process_id
            and window.get(Quartz.kCGWindowIsOnscreen) is True
            and window.get(Quartz.kCGWindowLayer) == 0
        ]
        if len(windows) != 1:
            raise GateError(f"Expected one visible bound Desktop window, found {len(windows)}")
        self._window_id = int(windows[0][Quartz.kCGWindowNumber])
        self._initial = dict(windows[0][Quartz.kCGWindowBounds])
        self.output.mkdir(parents=True, exist_ok=True)
        if self.session is not None:
            self.session.execute_script("""
                const veil=document.getElementById('pt-boot-fallback');
                if(!veil) throw new Error('Original loading surface unavailable');
                const proof=window.__PT_LOADING_PIXEL_INTERVAL__={shown:!veil.hasAttribute('data-hidden'),until:null};
                proof.observer=new MutationObserver(()=>{
                    if(!veil.hasAttribute('data-hidden')) proof.shown=true;
                    else if(proof.shown && proof.until===null) proof.until=performance.timeOrigin+performance.now();
                });
                proof.observer.observe(veil,{attributes:true,attributeFilter:['data-hidden']});
            """)
        self._thread = threading.Thread(target=self._capture, daemon=True)
        self._thread.start()
        return self

    def _capture(self) -> None:
        import Quartz

        deadline = time.monotonic() + 45
        try:
            while not self._stop.is_set() and time.monotonic() < deadline:
                started = time.time_ns() / 1e6
                windows = Quartz.CGWindowListCopyWindowInfo(
                    Quartz.kCGWindowListOptionIncludingWindow, self._window_id,
                )
                window = next((item for item in windows
                    if item.get(Quartz.kCGWindowNumber) == self._window_id
                    and item.get(Quartz.kCGWindowOwnerPID) == self.process_id), None)
                if window is None:
                    raise GateError("Bound Desktop window disappeared during loading motion")
                bounds = dict(window[Quartz.kCGWindowBounds])
                if (bounds["Width"], bounds["Height"]) != (self._initial["Width"], self._initial["Height"]):
                    sample = Quartz.CGWindowListCreateImage(
                        Quartz.CGRectNull, Quartz.kCGWindowListOptionIncludingWindow, self._window_id,
                        Quartz.kCGWindowImageBoundsIgnoreFraming | Quartz.kCGWindowImageNominalResolution,
                    )
                    if sample is None:
                        raise GateError("Native loading window pixels unavailable")
                    data = bytes(Quartz.CGDataProviderCopyData(Quartz.CGImageGetDataProvider(sample)))
                    size = (Quartz.CGImageGetWidth(sample), Quartz.CGImageGetHeight(sample))
                    image = Image.frombytes(
                        "RGBA", size, data, "raw", "BGRA", Quartz.CGImageGetBytesPerRow(sample), 1,
                    ).convert("RGB")
                    filename = f"native-loading-{len(self.frames):04}.png"
                    image.save(self.output / filename)
                    self.frames.append({
                        "file": filename, "timeMs": started, "size": list(size), "bounds": bounds,
                    })
                self._stop.wait(max(0, .025 - (time.time_ns() / 1e6 - started) / 1000))
        except Exception as error:
            self._error = error

    def __exit__(self, exc_type, exc_value, traceback) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=5)
            if self._thread.is_alive():
                raise GateError("Native loading pixel recorder did not stop")
        if self.session is not None:
            self.opaque_until_ms = self.session.execute_script("""
                const proof=window.__PT_LOADING_PIXEL_INTERVAL__;
                proof?.observer.disconnect();
                delete window.__PT_LOADING_PIXEL_INTERVAL__;
                return proof?.until ?? null;
            """)
        (self.output / "native-loading-trace.json").write_text(json.dumps({
            "ownerPid": self.process_id, "windowId": self._window_id,
            "initialBounds": self._initial, "frames": self.frames,
            "reducedMotion": self.reduced_motion,
            "opaqueUntilMs": self.opaque_until_ms,
            "error": str(self._error) if self._error else None,
        }, indent=2))
        if self._error is not None and exc_type is None:
            raise GateError(f"Native loading capture failed: {self._error}") from self._error

    def wait_for_release(self, timeout: float = 7) -> None:
        if self.session is None:
            raise GateError("Native loading release requires the bound session")
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if self.session.execute_script("""
                const veil=document.getElementById('pt-boot-fallback');
                return !!veil && veil.hasAttribute('data-hidden') && getComputedStyle(veil).opacity==='0';
            """):
                return
            self._stop.wait(.025)
        raise GateError("Original loading surface did not release after native motion")

    def verify(self) -> dict[str, object]:
        if not self.frames:
            raise GateError("Native loading transition did not change window size")
        final_size = self.frames[-1]["size"]
        changing = [frame for frame in self.frames if frame["size"] != final_size]
        if self.reduced_motion and not changing:
            result = {
                "status": "NOT_APPLICABLE", "pixelFrames": 0,
                "reason": "Reduced motion uses an immediate size change; destination UI is checked by the Journey",
            }
        else:
            if len(changing) < 3:
                raise GateError("Native loading motion needs at least three changing-size pixel frames")
            if self.opaque_until_ms is None:
                raise GateError("Native loading proof needs the original surface release timestamp")
            # Final-size loading frames still carry the anchor during WebKit
            # handback. Exclude only the real exit fade, not the destination size.
            opaque = [frame for frame in self.frames if frame["timeMs"] < self.opaque_until_ms]
            result = assert_loading_motion(opaque, self.output)
            result["changingSizeFrames"] = len(changing)
            result["finalSizeLoadingFrames"] = sum(frame["size"] == final_size for frame in opaque)
        (self.output / "native-loading-proof.json").write_text(json.dumps(result, indent=2))
        return result
