"""platform-core-kit: the material and slitting machine lists other programs read.

The lists come from the site's settings, not from the code, so a site with different materials needs no code change.
What must hold: the lists reflect the settings, a machine nobody named is still shown (as unknown) rather than hidden,
an unknown machine number is a clear "not found", and a malformed setting stops the system instead of being ignored.
"""
from __future__ import annotations

import importlib

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient


def load(monkeypatch, materials="H2,H5", machines="1, 2", names="1=分條1"):
    monkeypatch.setenv("VALID_MATERIALS_CSV", materials)
    monkeypatch.setenv("VALID_SLITTING_MACHINES_CSV", machines)
    monkeypatch.setenv("SLITTING_MACHINE_DISPLAY_NAMES_CSV", names)
    import app.config.constants as constants
    import app.api.routes_constants as routes
    importlib.reload(constants)
    importlib.reload(routes)
    api = FastAPI()
    api.include_router(routes.router)
    return TestClient(api)


def test_the_lists_are_the_ones_the_site_configured(monkeypatch):
    api = load(monkeypatch)
    assert api.get("/api/constants/materials").json() == ["H2", "H5"]
    machines = api.get("/api/constants/slitting-machines").json()
    assert [m["number"] for m in machines] == [1, 2]
    everything = api.get("/api/constants/all").json()
    assert everything["materials"] == ["H2", "H5"]


def test_a_machine_without_a_name_is_shown_as_unknown_not_dropped(monkeypatch):
    machines = load(monkeypatch).get("/api/constants/slitting-machines").json()
    assert [m["display_name"] for m in machines] == ["分條1", "未知"]


def test_an_unknown_machine_number_is_not_found(monkeypatch):
    api = load(monkeypatch)
    assert api.get("/api/constants/slitting-machines/1").status_code == 200
    assert api.get("/api/constants/slitting-machines/9").status_code == 404


def test_without_settings_the_lists_are_empty(monkeypatch):
    api = load(monkeypatch, materials="", machines="", names="")
    assert api.get("/api/constants/materials").json() == []
    assert api.get("/api/constants/slitting-machines").json() == []


@pytest.mark.parametrize("names", ["1", "1=", "x=分條"])
def test_a_malformed_name_setting_stops_the_system_instead_of_being_ignored(monkeypatch, names):
    with pytest.raises(ValueError):
        load(monkeypatch, names=names)
