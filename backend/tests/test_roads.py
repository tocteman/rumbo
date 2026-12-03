import pytest

from app.services import roads
from app.services.trips import CITIES


def test_every_road_joins_two_known_cities():
    for r in roads.roads():
        assert r.origin in CITIES
        assert r.destination in CITIES


def test_points_run_from_zero_to_the_road_length():
    for r in roads.roads():
        kms = [p.km for p in r.points]
        assert kms[0] == 0
        assert kms[-1] == pytest.approx(r.km, abs=0.1)
        assert kms == sorted(kms)


def test_the_way_back_is_the_same_road_reversed():
    there = roads.road("Cuenca", "Guayaquil")
    back = roads.road("Guayaquil", "Cuenca")

    assert back.km == there.km
    assert [p.name for p in back.points] == [p.name for p in reversed(there.points)]


def test_position_at_the_ends_is_the_city():
    r = roads.road("Cuenca", "Loja")

    assert roads.position_at(r, 0) == roads.CITY_COORDINATES["Cuenca"]
    assert roads.position_at(r, r.km) == roads.CITY_COORDINATES["Loja"]
    assert roads.position_at(r, r.km + 50) == roads.CITY_COORDINATES["Loja"]


def test_place_near_names_the_closest_point():
    r = roads.road("Cuenca", "Guayaquil")
    molleturo = next(p for p in r.points if p.name == "Molleturo")

    assert roads.place_near(r, molleturo.km + 2) == "Molleturo"


def test_there_is_no_road_to_quito():
    assert roads.road("Cuenca", "Quito") is None
    assert "Quito" not in CITIES


def test_where_each_city_can_go():
    def names(city):
        return [r.destination for r in roads.destinations_from(city)]

    assert names("Cuenca") == ["Guayaquil", "Machala", "Loja", "Azogues", "Paute", "Gualaceo"]
    assert names("Guayaquil") == ["Cuenca", "Machala"]
    assert names("Machala") == ["Cuenca", "Guayaquil"]
    for city in ("Loja", "Azogues", "Paute", "Gualaceo"):
        assert names(city) == ["Cuenca"]
    assert names("Quito") == []


@pytest.mark.parametrize(
    ("origin", "destination", "hours", "points"),
    [
        (
            "Cuenca",
            "Guayaquil",
            4.0,
            [0.0, 11.3, 38.8, 68.8, 112.3, 145.7, 185.5, 195.0],
        ),
        ("Cuenca", "Machala", 3.5, [0.0, 17.3, 48.0, 80.1, 126.2, 158.9, 185.0]),
        ("Cuenca", "Loja", 4.5, [0.0, 34.3, 71.5, 108.3, 137.4, 157.2, 205.0]),
        ("Cuenca", "Azogues", 0.8, [0.0, 11.2, 20.7, 33.0]),
        ("Cuenca", "Paute", 1.0, [0.0, 12.2, 22.5, 33.8, 42.0]),
        ("Cuenca", "Gualaceo", 0.9, [0.0, 10.7, 19.6, 27.7, 36.0]),
        (
            "Guayaquil",
            "Machala",
            3.0,
            [0.0, 7.9, 40.8, 68.5, 88.0, 127.1, 169.0, 185.0],
        ),
    ],
)
def test_the_km_of_each_point(origin, destination, hours, points):
    r = roads.road(origin, destination)

    assert r.hours == hours
    assert [p.km for p in r.points] == points


def test_the_route_weights_from_each_base():
    assert roads.ROUTE_WEIGHTS == {
        "Cuenca": {
            "Guayaquil": 4,
            "Azogues": 3,
            "Machala": 2,
            "Loja": 2,
            "Paute": 2,
            "Gualaceo": 2,
        },
        "Guayaquil": {"Machala": 4, "Cuenca": 3},
    }


def test_position_between_points_is_interpolated():
    r = roads.road("Cuenca", "Azogues")
    a, b = r.points[0], r.points[1]
    middle = (a.km + b.km) / 2

    assert roads.position_at(r, middle) == (
        round((a.lat + b.lat) / 2, 5),
        round((a.lon + b.lon) / 2, 5),
    )
    assert roads.position_at(r, -5) == roads.CITY_COORDINATES["Cuenca"]
