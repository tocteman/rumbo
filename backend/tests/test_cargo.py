import random

from app.services.cargo import CAPACITY_KG, GOODS, pick_cargo
from app.services.trips import CITIES


def test_every_city_ships_something():
    assert set(GOODS) == set(CITIES)


def test_the_load_fits_the_vehicle():
    rng = random.Random(1)
    for vehicle_type, capacity in CAPACITY_KG.items():
        for city in CITIES:
            _, _, weight = pick_cargo(rng, city, vehicle_type)
            assert 0 < weight <= capacity


def test_paute_ships_flowers():
    client, cargo, _ = pick_cargo(random.Random(3), "Paute", "van")
    assert any(cargo == c for c, _ in GOODS["Paute"])
    assert client


def test_capacity_by_vehicle_type():
    assert CAPACITY_KG == {
        "heavy_truck": 12_000,
        "light_truck": 5_000,
        "van": 2_000,
        "pickup": 1_000,
    }


def test_an_unknown_city_or_type_ships_like_cuenca_in_a_light_truck():
    rng = random.Random(2)
    for _ in range(50):
        client, cargo, weight = pick_cargo(rng, "Quito", "bus")
        assert any(cargo == c and client in clients for c, clients in GOODS["Cuenca"])
        assert 0.45 * 5_000 - 25 <= weight <= 0.95 * 5_000 + 25
        assert weight % 50 == 0
