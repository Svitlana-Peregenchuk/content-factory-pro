import importlib

import pytest


@pytest.fixture
def main(monkeypatch):
    for name in ("APIFY_TOKEN", "ACTOR_DEFAULT_KEY_VALUE_STORE_ID", "ACTOR_DEFAULT_DATASET_ID"):
        monkeypatch.setenv(name, "test")
    return importlib.import_module("main")


def test_drive_links_become_direct_downloads(main):
    for link in ("https://drive.google.com/file/d/abc-123/view", "https://drive.google.com/open?id=abc-123"):
        assert "id=abc-123&" in main.drive_url(link)
    assert main.drive_url("https://example.com/photo.jpg") is None


def test_emoji_are_removed_because_the_fonts_lack_them(main):
    assert main.text({"title": "Sea view 🌊"}, "title") == {"title": "Sea view"}


def test_unknown_format_returns_an_error_instead_of_crashing(main, tmp_path):
    result = main.process({"id": "x", "type": "poster"}, None, tmp_path, None)
    assert result["ok"] is False and result["code"] == "FAILED"
