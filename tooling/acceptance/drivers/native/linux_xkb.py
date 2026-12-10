"""Read-only XKB qualification on the original Xlib connection.

python-xlib does not expose XKB. These three requests use the XKB 1.0 wire
contract (XKBproto.h), without another connection that could deadlock under
the caller's server grab.
"""
from __future__ import annotations

import struct
from dataclasses import dataclass

from tooling.acceptance.core.errors import DriverError


def _request(display, minor: int, body: bytes) -> bytes:
    from Xlib.protocol import rq

    class Read(rq.ReplyRequest):
        _request = rq.Struct(
            rq.Card8("opcode"), rq.Card8("minor"), rq.RequestLength(),
            rq.Binary("body", pad=0),
        )
        _reply = rq.Struct(
            rq.ReplyCode(), rq.Card8("detail"), rq.Card16("sequence_number"),
            rq.Card32("length"), rq.Binary("data", pad=0),
        )

    extension = display.query_extension("XKEYBOARD")
    if extension is None or not extension.present:
        raise DriverError("Linux native keyboard requires XKB")
    reply = Read(
        display=display.display, opcode=extension.major_opcode, minor=minor, body=body,
    )
    if len(reply.data) != 24 + 4 * reply.length:
        raise DriverError("Linux native keyboard received an invalid XKB reply")
    if minor == 0 and not reply.detail:
        raise DriverError("Linux native keyboard requires XKB 1.0")
    return reply.data


def require_default_state(display) -> None:
    # XkbUseCoreKbd=0x100, X_KBGetState=4. Modifier and group state include
    # effective/base/latched/locked values, not just the core pointer mask.
    state = _request(display, 4, struct.pack("=HH", 0x100, 0))
    if any(state[:10]) or any(state[10:15]):
        raise DriverError("Linux native text requires released XKB modifiers and group zero")


@dataclass(frozen=True)
class KeyboardMap:
    wire: bytes
    types: tuple
    keys: dict
    actions: dict
    behaviors: frozenset[int]

    def symbol(self, code: int, modifiers: int) -> int | None:
        key = self.keys.get(code)
        if key is None or code in self.behaviors:
            return None
        indexes, group_info, width, symbols = key
        if not group_info & 0x0F or not width or not symbols:
            return None
        if indexes[0] >= len(self.types):
            return None
        mask, entries = self.types[indexes[0]]
        # Current support is group zero with ordinary Shift/Lock key types.
        # Refuse custom Control/virtual/group-dependent symbol selection.
        if mask & ~3:
            return None
        level = 0
        for active, entry_mask, entry_level in entries:
            if active and modifiers & mask == entry_mask:
                level = entry_level
                break
        if level >= width or level >= len(symbols):
            return None
        return symbols[level]

    def mapped(self, symbol: int) -> tuple[int, bool]:
        for shifted in (False, True):
            for code in self.keys:
                if self.symbol(code, int(shifted)) == symbol:
                    actions = self.actions.get(code, ())
                    if all(not action[0] for action in actions):
                        return code, shifted
        raise DriverError("Linux native text has no qualified XKB mapping")

    def modifier(self, symbol: int, slot: int, bindings) -> int:
        mask = 1 << slot
        for code in self.keys:
            if self.symbol(code, 0) != symbol or code not in bindings[slot]:
                continue
            if any(code in values for index, values in enumerate(bindings) if index != slot):
                continue
            actions = self.actions.get(code, ())
            # SetMods may carry ClearLocks (1) or UseModMapMods (4). The
            # caller verifies zero locked/latched state before any event,
            # so ClearLocks cannot change a pre-existing lock.
            if actions and all(
                action[0] == 1 and action[1] & ~5 == 0
                and action[2] == mask and action[3] == mask
                and not any(action[4:]) for action in actions
            ):
                return code
        raise DriverError("Linux native text has no qualified modifier binding")


def read_keyboard(display) -> KeyboardMap:
    _request(display, 0, struct.pack("=HH", 1, 0))
    # All key types, symbols, actions and behaviors; no caller-selected subset.
    data = _request(display, 8, struct.pack("=HHH", 0x100, 0x33, 0) + bytes(18))
    if len(data) < 32 or struct.unpack_from("=H", data, 4)[0] != 0x33 or data[6]:
        raise DriverError("Linux native keyboard has an incomplete XKB map")
    first_symbol, symbol_count = data[9], data[12]
    first_action, action_count = data[13], data[16]
    behavior_count = data[19]
    offset = 32

    def take(size: int) -> bytes:
        nonlocal offset
        if offset + size > len(data):
            raise DriverError("Linux native keyboard has a truncated XKB map")
        result = data[offset:offset + size]
        offset += size
        return result

    types = []
    for _ in range(data[7]):
        mask, real, virtual, levels, count, preserve, _ = struct.unpack("=BBHBBBB", take(8))
        entries = []
        for _ in range(count):
            active, entry_mask, level, _, _, _ = struct.unpack("=BBBBHH", take(8))
            entries.append((active, entry_mask, level))
        if preserve:
            take(count * 4)
        types.append((mask if not virtual else 0xFF, tuple(entries)))
    keys = {}
    for code in range(first_symbol, first_symbol + symbol_count):
        index0, index1, index2, index3, group_info, width, count = struct.unpack(
            "=BBBBBBH", take(8),
        )
        symbols = struct.unpack(f"={count}I", take(count * 4))
        keys[code] = ((index0, index1, index2, index3), group_info, width, symbols)
    counts = take(action_count)
    take((-action_count) % 4)
    actions = {}
    for code, count in enumerate(counts, first_action):
        if count:
            actions[code] = tuple(take(8) for _ in range(count))
    behaviors = frozenset(take(4)[0] for _ in range(behavior_count))
    if offset != len(data):
        raise DriverError("Linux native keyboard has an unexpected XKB map tail")
    return KeyboardMap(data, tuple(types), keys, actions, behaviors)
