"""analytical-four-kit: the routes carried over from the source system's analysis page.

These routes read the imported records, so their module needs the shared database session and the record models that other
Kits provide. The release gate runs the tests against the merged backend, where those are present. With this Kit on its own
they are absent: the file is then reported as skipped, with the reason, instead of stopping the collection of every other
test of the Kit. No database, no model and no real data are used.
"""
from __future__ import annotations

import pytest

pytest.importorskip("app.api.deps", reason="needs the merged backend: the analysis routes use other Kits' database session and record models")

from app.api import routes_analytics_records as routes  # noqa: E402


def test_only_the_routes_of_the_frozen_source_inventory_are_exposed():
    # Every exposed route must be traceable to a canvas node (criterion S6). The source's realtime-analysis route is not
    # called by its own screens and is not in the inventory, so it is not carried over.
    exposed = sorted((sorted(route.methods)[0], route.path) for route in routes.router.routes)
    base = "/api/v2/analytics"  # the router carries this prefix itself, as in the source system
    assert exposed == [(method, base + path) for method, path in [
        ("GET", "/artifacts"),
        ("GET", "/artifacts/{artifact_key}"),
        ("GET", "/artifacts/{artifact_key}/detail/{item_id}"),
        ("GET", "/artifacts/{artifact_key}/list"),
        ("GET", "/artifacts/{artifact_key}/resolve-input"),
        ("GET", "/artifacts/{artifact_key}/snapshot"),
        ("GET", "/flatten"),
        ("GET", "/flatten/monthly"),
        ("GET", "/health"),
        ("POST", "/analyze"),
        ("POST", "/complaint-analysis"),
        ("POST", "/extraction-analysis"),
    ]]


@pytest.mark.parametrize("product_id, accepted", [
    ("9901011_01_3", True), ("20990103_P91_M-701_301", True), ("", False), ("   ", False), ("plainword", False)])
def test_a_product_id_is_only_looked_up_when_it_looks_like_one(product_id, accepted):
    assert routes._looks_like_supported_product_id(product_id) is accepted
