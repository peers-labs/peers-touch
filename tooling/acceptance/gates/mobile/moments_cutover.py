"""Observe a signed public post from the original Mobile composer."""

from collections.abc import Callable, Mapping
import json
import re
from typing import Any

from tooling.acceptance.core import DriverError, GateError


def canonical_public_post_id(value: Any) -> bool:
    return (
        isinstance(value, str)
        and re.fullmatch(r"[1-9][0-9]{0,18}", value) is not None
        and int(value) <= (1 << 63) - 1
    )


def require_public_post(row: Mapping[str, Any]) -> str:
    if not canonical_public_post_id(row.get("postId")):
        raise GateError("Verified feed did not return a canonical public post ID")
    if row.get("deleted") is not False or row.get("audienceKind") != 1:
        raise GateError("Verified feed did not return a live public post")
    reference = row.get("publicFeedRef")
    match = re.fullmatch(
        r"oss://[A-Za-z0-9][A-Za-z0-9._-]{0,254}/post/([1-9][0-9]{0,18})",
        reference,
    ) if isinstance(reference, str) else None
    if not match or not canonical_public_post_id(match.group(1)):
        raise GateError("Verified feed did not return a canonical public post reference")
    return reference


def read_mobile_moments_feed(session: Any) -> dict[str, Any] | None:
    """Leave a superseded refresh pending; propagate actual read failures."""
    try:
        value = session.call_action("moments.feed.read")
    except DriverError as error:
        marker = "acceptance.mobile.momentsFeedUnavailable:"
        detail = str(error).partition(marker)[2]
        try:
            snapshot = json.loads(detail)
        except (TypeError, ValueError):
            raise error
        if snapshot == {"loadState": "idle", "failure": None, "errorMessage": ""}:
            return None
        raise
    if not isinstance(value, Mapping):
        raise GateError("Mobile Moments feed did not return an object")
    return dict(value)


def open_mobile_moments_feed(gate: Any, session: Any) -> None:
    """Return through the retained pane's visible Feed control."""
    session.call_action("navigation.apply", {"kind": "primary", "routeId": "tab:moments"})
    gate._click_ui(
        session, '.mobile-moments-scopes [data-action-id="segment.feed"]',
        "Select Moments Feed",
    )
    gate._wait_ui(
        session, '[data-acceptance-id="social-moments-page"]', "Visible Moments Feed",
    )


def open_mobile_moments_scope(gate: Any, session: Any, scope: str) -> None:
    """Use the current header menu and observe its controlled feed scope."""
    if scope not in {"home", "explore"}:
        raise GateError("Unknown Mobile Moments feed scope")
    open_mobile_moments_feed(gate, session)
    page = '[data-acceptance-id="social-moments-page"]'
    gate._wait_ui(session, page, "Moments feed before scope selection")
    current = gate._wait_ui_attribute_value(
        session,
        page,
        "data-feed-scope",
        "Current visible Moments feed scope",
    )
    if current != scope:
        gate._click_ui(session, '[data-action-id="moments.more"]', "Moments more menu")
        gate._click_ui(session, '[data-action-id="moments.explore"]', f"Moments {scope} scope")
    gate._wait_ui_attribute(session, page, "data-feed-scope", scope, f"Moments {scope} readback")


def assert_public_composer_signed(
    gate: Any, session: Any, receiver: Any, actor_ptid: str, text: str,
    *, capture_receiver: Callable[[], Mapping[str, Any]],
) -> dict[str, Any]:
    open_mobile_moments_feed(gate, session)
    gate._click_ui(session, '[data-acceptance-id="social-composer-open"]', "Public composer")
    gate._set_ui_value(session, '[data-acceptance-id="social-composer-text"]', text, "Public draft")
    gate._click_ui(session, '[data-acceptance-id="social-composer-publish"]', "Signed public publish")
    gate._wait_ui_absent(session, '[data-acceptance-id="social-composer"]', "Committed public composer")
    feed = gate._wait_for_value(
        lambda: read_mobile_moments_feed(session), "Verified public author feed",
    )
    posts = feed.get("posts") if isinstance(feed, dict) else None
    matching = [row for row in posts if isinstance(row, dict)
                and row.get("text") == text and row.get("authorPtid") == actor_ptid] if isinstance(posts, list) else []
    if len(matching) != 1:
        raise GateError("Verified sender feed did not read back exactly one authored public post")
    post = matching[0]
    reference = require_public_post(post)
    post_id = post["postId"]
    open_mobile_moments_scope(gate, receiver, "explore")
    receiver_feed = gate._wait_for_value(
        lambda: read_mobile_moments_feed(receiver), "Verified public receiver feed",
    )
    receiver_posts = receiver_feed.get("posts") if isinstance(receiver_feed, dict) else None
    received_posts = [
        row for row in receiver_posts if isinstance(row, dict)
        and row.get("publicFeedRef") == reference
        and row.get("text") == text and row.get("authorPtid") == actor_ptid
    ] if isinstance(receiver_posts, list) else []
    if len(received_posts) != 1:
        raise GateError("Verified receiver feed did not return exactly the authored public reference")
    require_public_post(received_posts[0])
    received = gate._wait_post_visible(receiver, post_id, text)
    return {"publicPostId": post_id, "publicPostRef": reference,
            "publicSenderVerifiedReadback": post,
            "publicReceiverVerifiedReadback": received_posts[0],
            "publicReceiverReadback": received,
            "publicReceiverScreenshot": dict(capture_receiver())}
