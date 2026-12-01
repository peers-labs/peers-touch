"""Bounded Xdnd copy transfer; the caller owns actor files and the target PID."""
from __future__ import annotations

import math
import select
import time
from typing import Any

from tooling.acceptance.core.errors import DriverError


def drop_files(
    display: Any, target: Any, uris: tuple[str, ...], point: tuple[float, float],
    *, timeout_seconds: float = 3.0,
) -> None:
    from Xlib import X, Xatom, protocol

    if (
        not uris or timeout_seconds <= 0 or not math.isfinite(timeout_seconds)
        or len(point) != 2
        or any(not math.isfinite(value) or not 0 <= value <= 65535 for value in point)
    ):
        raise DriverError("Native file drop has invalid coordinates, files or deadline")
    atoms = {name: display.intern_atom(name) for name in (
        "XdndAware", "XdndEnter", "XdndPosition", "XdndStatus", "XdndDrop",
        "XdndFinished", "XdndLeave", "XdndSelection", "XdndActionCopy",
        "text/uri-list", "TARGETS", "_PT_XDND_TIME",
    )}
    aware = target.get_full_property(atoms["XdndAware"], Xatom.ATOM)
    if aware is None or len(aware.value) != 1 or int(aware.value[0]) < 5:
        raise DriverError("Native file drop target does not support Xdnd version 5")
    if display.get_selection_owner(atoms["XdndSelection"]):
        raise DriverError("Native file drop selection is already owned")
    content = ("\r\n".join(uris) + "\r\n").encode("utf-8")
    deadline = time.monotonic() + timeout_seconds
    source = display.screen().root.create_window(
        0, 0, 1, 1, 0, X.CopyFromParent, X.InputOutput, X.CopyFromParent,
        event_mask=X.PropertyChangeMask,
    )
    finished = False
    entered = False

    def send(name: str, values: list[int]) -> None:
        target.send_event(protocol.event.ClientMessage(
            window=target, client_type=atoms[name], data=(32, values),
        ), event_mask=0)
        display.flush()

    def next_event() -> Any:
        if time.monotonic() >= deadline:
            raise DriverError("Native file drop timed out before accepted completion")
        while not display.pending_events():
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise DriverError("Native file drop timed out before accepted completion")
            select.select([display.fileno()], [], [], remaining)
        return display.next_event()

    try:
        source.change_property(atoms["_PT_XDND_TIME"], Xatom.INTEGER, 8, b"1")
        display.flush()
        while True:
            event = next_event()
            if event.type == X.PropertyNotify and event.atom == atoms["_PT_XDND_TIME"]:
                timestamp = event.time
                break
        source.set_selection_owner(atoms["XdndSelection"], timestamp)
        display.sync()
        if display.get_selection_owner(atoms["XdndSelection"]).id != source.id:
            raise DriverError("Native file drop could not own its Xdnd selection")
        send("XdndEnter", [source.id, 5 << 24, atoms["text/uri-list"], 0, 0])
        entered = True
        send("XdndPosition", [
            source.id, 0, (int(point[0]) << 16) | int(point[1]),
            timestamp, atoms["XdndActionCopy"],
        ])
        dropped = False
        transferred = False
        last_request: dict[str, object] = {}
        while not finished:
            event = next_event()
            if event.type == X.SelectionRequest:
                prop = event.property or event.target
                requestor = event.requestor
                # GTK uses an invisible sibling window for selection requests.
                # X resource IDs bind it to the qualified target's X client;
                # an unrelated client's window cannot receive the actor URIs.
                client_mask = ~int(display.display.info.resource_id_mask)
                allowed = requestor.id & client_mask == target.id & client_mask
                last_request = {
                    "requestor": requestor.id, "target": target.id,
                    "allowed": allowed, "requestedType": event.target,
                }
                # WebKit requests the offered URIs during drag entry to decide
                # whether it can accept the copy. GTK may instead read on drop.
                # Both reads belong to the entered, qualified target client;
                # only XdndStatus may authorize sending the actual XdndDrop.
                if allowed and entered and event.selection == atoms["XdndSelection"]:
                    if event.target == atoms["TARGETS"]:
                        requestor.change_property(
                            prop, Xatom.ATOM, 32,
                            [atoms["TARGETS"], atoms["text/uri-list"]],
                        )
                    elif event.target == atoms["text/uri-list"]:
                        requestor.change_property(prop, event.target, 8, content)
                        transferred = True
                    else:
                        prop = X.NONE
                else:
                    prop = X.NONE
                requestor.send_event(protocol.event.SelectionNotify(
                    time=event.time, requestor=requestor,
                    selection=event.selection, target=event.target, property=prop,
                ), event_mask=0)
                display.flush()
            elif event.type == X.ClientMessage:
                if event.window.id != source.id:
                    continue
                _, data = event.data
                if int(data[0]) != target.id:
                    raise DriverError("Native file drop received a foreign target response")
                if event.client_type == atoms["XdndStatus"] and not dropped:
                    if not int(data[1]) & 1 or int(data[4]) != atoms["XdndActionCopy"]:
                        raise DriverError("Native file drop target refused the copy")
                    send("XdndDrop", [source.id, 0, timestamp, 0, 0])
                    dropped = True
                elif event.client_type == atoms["XdndFinished"]:
                    if (
                        not dropped or not transferred or not int(data[1]) & 1
                        or int(data[2]) != atoms["XdndActionCopy"]
                    ):
                        raise DriverError(
                            "Native file drop did not finish an accepted copy: "
                            f"dropped={dropped}, transferred={transferred}, "
                            f"accepted={bool(int(data[1]) & 1)}, request={last_request}"
                        )
                    finished = True
    except DriverError:
        raise
    except Exception as error:
        raise DriverError("Native Xdnd transfer failed") from error
    finally:
        try:
            if entered and not finished:
                send("XdndLeave", [source.id, 0, 0, 0, 0])
        finally:
            source.destroy()
            display.sync()
