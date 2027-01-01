import pytest
from PIL import Image

from layout import SANS, TextTooLong, choose, compose, font, wrap

WIDE, TALL = Image.new("RGB", (1600, 1000), "steelblue"), Image.new("RGB", (1000, 1600), "steelblue")


@pytest.mark.parametrize("kind, size", [("story", (1080, 1920)), ("carousel", (1080, 1350))])
@pytest.mark.parametrize("photo", [WIDE, TALL, None])
@pytest.mark.parametrize("number", ["01 / 05", "02 / 05", "03 / 05"])
def test_every_layout_has_the_platform_size(kind, size, photo, number):
    frame, shortened = compose(photo, kind, title="Old town", body="A short text.", number=number, brand="Andalusia")
    assert frame.size == size
    assert not shortened


def test_layout_depends_on_position_and_orientation():
    assert choose(WIDE, 1, 5) == "cover"
    assert choose(WIDE, 2, 5) == "page"
    assert choose(WIDE, 3, 5) == "inset"
    assert choose(TALL, 2, 5) == "full"


def test_long_body_is_cut_at_a_sentence():
    assert compose(TALL, "carousel", title="Title", body="This sentence is repeated many times. " * 40)[1]


def test_impossible_headline_is_reported():
    with pytest.raises(TextTooLong):
        compose(TALL, "carousel", title="Very long headline " * 60)


def test_price_is_not_split_between_lines():
    assert any("2\u00a0200\u00a0000\u00a0€" in line for line in wrap("The asking price is 2 200 000 €", font(SANS, 38, 400), 300))
