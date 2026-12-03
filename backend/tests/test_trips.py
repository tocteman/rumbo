import datetime as _dt

import pytest

from app.clock import utcnow
from app.config import settings
from app.models import Assignment, Driver, OdometerReading, Trip, TripEvent


def test_a_trip_carries_its_cargo(client, login, on_duty):
    login(role="fleet_manager")
    vehicle, driver = on_duty()

    response = client.post(
        "/api/trips",
        json={
            "vehicle_id": vehicle.id,
            "driver_id": driver.id,
            "origin": "Paute",
            "destination": "Cuenca",
            "departed_at": utcnow().isoformat(),
            "client": "Flores de Paute",
            "cargo": "Rosas de exportación",
            "weight_kg": 1800,
        },
    )

    assert response.status_code == 201
    trip = response.json()
    assert (trip["client"], trip["cargo"], trip["weight_kg"]) == (
        "Flores de Paute",
        "Rosas de exportación",
        1800,
    )


def test_cargo_is_optional(client, login, on_duty):
    login(role="fleet_manager")
    vehicle, driver = on_duty()

    response = client.post(
        "/api/trips",
        json={
            "vehicle_id": vehicle.id,
            "driver_id": driver.id,
            "origin": "Cuenca",
            "destination": "Gualaceo",
            "departed_at": utcnow().isoformat(),
        },
    )

    assert response.status_code == 201
    assert response.json()["weight_kg"] == 0


def test_quito_is_no_longer_a_destination(client, login, on_duty):
    login(role="fleet_manager")
    vehicle, driver = on_duty()

    response = client.post(
        "/api/trips",
        json={
            "vehicle_id": vehicle.id,
            "driver_id": driver.id,
            "origin": "Cuenca",
            "destination": "Quito",
            "departed_at": utcnow().isoformat(),
        },
    )

    assert response.status_code == 422
    assert "Paute" in client.get("/api/trips/cities").json()


def test_old_trips_to_cities_no_longer_offered_still_list(client, db, login, on_duty):
    login()
    vehicle, driver = on_duty()
    db.add(
        Trip(
            vehicle_id=vehicle.id,
            driver_id=driver.id,
            origin="Cuenca",
            destination="Quito",
            departed_at=utcnow(),
            start_km=1000,
        )
    )
    db.commit()

    response = client.get("/api/trips")

    assert response.status_code == 200
    assert response.json()["items"][0]["destination"] == "Quito"


KEY = {"X-Device-Key": settings.device_key}
SESSION_EXPIRED = "Sesión no válida o expirada"
FORBIDDEN = "No tiene permiso para esta acción"


def has_zone(text: str) -> bool:
    # Solo que la fecha-hora traiga zona: el formato exacto cambia en Node (plan §5).
    return _dt.datetime.fromisoformat(text.replace("Z", "+00:00")).tzinfo is not None


def new_trip(http, vehicle, driver, **fields):
    body = {
        "vehicle_id": vehicle.id,
        "driver_id": driver.id,
        "origin": "Cuenca",
        "destination": "Loja",
        "departed_at": utcnow().isoformat(),
    }
    body.update(fields)
    return http.post("/api/trips", json=body)


def add_trip(db, vehicle, driver, departed_at, arrived_at=None, **fields):
    trip = Trip(
        vehicle_id=vehicle.id,
        driver_id=driver.id,
        origin=fields.pop("origin", "Cuenca"),
        destination=fields.pop("destination", "Loja"),
        departed_at=departed_at,
        arrived_at=arrived_at,
        start_km=fields.pop("start_km", 1000),
        end_km=fields.pop("end_km", None),
        **fields,
    )
    db.add(trip)
    db.commit()
    return trip


def test_the_cities_are_the_seven_offered_in_order(client, login):
    login(role="mechanic")

    response = client.get("/api/trips/cities")

    assert response.status_code == 200
    assert response.json() == [
        "Azogues",
        "Cuenca",
        "Gualaceo",
        "Guayaquil",
        "Loja",
        "Machala",
        "Paute",
    ]


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", "/api/trips/cities"),
        ("GET", "/api/trips"),
        ("POST", "/api/trips"),
        ("POST", "/api/trips/1/close"),
    ],
)
def test_trips_need_a_session(client, method, path):
    response = client.request(method, path, json={})

    assert response.status_code == 401
    assert response.json() == {"detail": SESSION_EXPIRED}


def test_a_mechanic_cannot_open_or_close_trips(client, login, on_duty):
    login(role="mechanic")
    vehicle, driver = on_duty()

    opened = new_trip(client, vehicle, driver)
    closed = client.post(
        "/api/trips/1/close", json={"arrived_at": utcnow().isoformat(), "end_km": 1}
    )

    assert (opened.status_code, opened.json()) == (403, {"detail": FORBIDDEN})
    assert (closed.status_code, closed.json()) == (403, {"detail": FORBIDDEN})


def test_the_role_is_checked_before_the_body(client, login):
    login(role="mechanic")

    assert client.post("/api/trips", json={}).status_code == 403


def test_a_new_trip_has_this_shape(client, login, on_duty):
    login(role="admin")
    vehicle, driver = on_duty()

    response = new_trip(client, vehicle, driver)

    assert response.status_code == 201
    trip = response.json()
    assert has_zone(trip.pop("departed_at"))
    assert isinstance(trip.pop("id"), int)
    assert trip == {
        "vehicle_id": vehicle.id,
        "plate": "ABC-1234",
        "driver_id": driver.id,
        "driver_name": "Marco Pesántez",
        "origin": "Cuenca",
        "destination": "Loja",
        "arrived_at": None,
        "start_km": 120_000,
        "end_km": None,
        "distance_km": None,
        "client": "",
        "cargo": "",
        "weight_kg": 0,
    }


def test_start_km_can_be_given(client, login, on_duty):
    login(role="fleet_manager")
    vehicle, driver = on_duty()

    response = new_trip(client, vehicle, driver, start_km=119_500)

    assert response.json()["start_km"] == 119_500


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("start_km", -1),
        ("weight_kg", -1),
        ("client", "x" * 121),
        ("origin", "Quito"),
        ("extra", 1),
    ],
)
def test_a_bad_trip_body_is_refused(client, login, on_duty, field, value):
    login(role="fleet_manager")
    vehicle, driver = on_duty()

    response = new_trip(client, vehicle, driver, **{field: value})

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == ["body", field]


def test_a_trip_without_departure_is_refused(client, login, on_duty):
    login(role="fleet_manager")
    vehicle, driver = on_duty()

    response = client.post(
        "/api/trips",
        json={
            "vehicle_id": vehicle.id,
            "driver_id": driver.id,
            "origin": "Cuenca",
            "destination": "Loja",
        },
    )

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == ["body", "departed_at"]


def test_a_trip_needs_an_existing_vehicle_then_driver(client, login, on_duty):
    login(role="fleet_manager")
    vehicle, driver = on_duty()

    no_vehicle = client.post(
        "/api/trips",
        json={
            "vehicle_id": 999,
            "driver_id": 999,
            "origin": "Cuenca",
            "destination": "Loja",
            "departed_at": utcnow().isoformat(),
        },
    )
    no_driver = new_trip(client, vehicle, driver, driver_id=999)

    assert (no_vehicle.status_code, no_vehicle.json()) == (
        404,
        {"detail": "Vehículo no encontrado"},
    )
    assert (no_driver.status_code, no_driver.json()) == (
        404,
        {"detail": "Conductor no encontrado"},
    )


def test_origin_and_destination_must_differ(client, login, on_duty):
    login(role="fleet_manager")
    vehicle, driver = on_duty()

    response = new_trip(client, vehicle, driver, destination="Cuenca")

    assert (response.status_code, response.json()) == (
        409,
        {"detail": "El origen y el destino son la misma ciudad"},
    )


@pytest.mark.parametrize("vehicle_status", ["in_shop", "out_of_service", "retired"])
def test_only_an_active_vehicle_travels(client, db, login, on_duty, vehicle_status):
    login(role="fleet_manager")
    vehicle, driver = on_duty()
    vehicle.status = vehicle_status
    db.commit()

    response = new_trip(client, vehicle, driver)

    assert (response.status_code, response.json()) == (
        409,
        {"detail": "El vehículo ABC-1234 no está disponible para viajar"},
    )


def test_a_vehicle_on_a_trip_cannot_start_another(client, login, on_duty):
    login(role="fleet_manager")
    vehicle, driver = on_duty()
    new_trip(client, vehicle, driver)

    response = new_trip(client, vehicle, driver, destination="Azogues")

    assert (response.status_code, response.json()) == (
        409,
        {"detail": "El vehículo ABC-1234 ya está en un viaje"},
    )


def test_the_driver_must_be_assigned_to_the_vehicle(client, login, on_duty):
    login(role="fleet_manager")
    vehicle, _ = on_duty()
    _, other = on_duty(plate="XYZ-9876", cedula="0102030405")

    response = new_trip(client, vehicle, other)

    assert (response.status_code, response.json()) == (
        409,
        {"detail": "Marco Pesántez no está asignado a ABC-1234 en esa fecha"},
    )


def test_the_assignment_is_checked_on_the_ecuador_date_of_departure(client, db, login):
    from app.models import Vehicle

    login(role="fleet_manager")
    vehicle = Vehicle(
        plate="ABC-1234",
        make="Hino",
        model="Serie 500 GH",
        year=2021,
        type="heavy_truck",
        base="Cuenca",
        odometer_km=1000,
        status="active",
    )
    driver = Driver(
        first_name="Marco",
        last_name="Pesántez",
        cedula="0103456786",
        license_type="E",
        license_expires_on=_dt.date(2030, 1, 1),
        base="Cuenca",
    )
    db.add_all([vehicle, driver])
    db.flush()
    db.add(Assignment(driver=driver, vehicle=vehicle, starts_on=_dt.date(2026, 3, 1)))
    db.commit()

    # 02:30 UTC del 1 de marzo son las 21:30 del 28 de febrero en Ecuador.
    before = new_trip(client, vehicle, driver, departed_at="2026-03-01T02:30:00Z")
    after = new_trip(client, vehicle, driver, departed_at="2026-03-01T05:30:00Z")

    assert (before.status_code, before.json()) == (
        409,
        {"detail": "Marco Pesántez no está asignado a ABC-1234 en esa fecha"},
    )
    assert after.status_code == 201


def test_trips_list_newest_first_with_this_shape(client, db, login, on_duty):
    login(role="mechanic")
    vehicle, driver = on_duty()
    now = utcnow()
    add_trip(
        db,
        vehicle,
        driver,
        now - _dt.timedelta(days=3),
        now - _dt.timedelta(days=2),
        end_km=1205,
        client="Hogar Austral",
        cargo="Electrodomésticos",
        weight_kg=1750,
    )
    add_trip(db, vehicle, driver, now - _dt.timedelta(days=1), destination="Azogues")

    response = client.get("/api/trips")

    assert response.status_code == 200
    page = response.json()
    assert (page["total"], page["page"], page["page_size"]) == (2, 1, 10)
    newest, oldest = page["items"]
    assert newest["destination"] == "Azogues"
    assert (newest["arrived_at"], newest["end_km"], newest["distance_km"]) == (None, None, None)
    assert has_zone(oldest.pop("departed_at")) and has_zone(oldest.pop("arrived_at"))
    oldest.pop("id")
    assert oldest == {
        "vehicle_id": vehicle.id,
        "plate": "ABC-1234",
        "driver_id": driver.id,
        "driver_name": "Marco Pesántez",
        "origin": "Cuenca",
        "destination": "Loja",
        "start_km": 1000,
        "end_km": 1205,
        "distance_km": 205,
        "client": "Hogar Austral",
        "cargo": "Electrodomésticos",
        "weight_kg": 1750,
    }


def test_trips_filter_by_vehicle_driver_and_status(client, db, login, on_duty):
    login()
    first, first_driver = on_duty()
    second, second_driver = on_duty(plate="XYZ-9876", cedula="0102030405")
    now = utcnow()
    closed = add_trip(
        db, first, first_driver, now - _dt.timedelta(days=2), now - _dt.timedelta(days=1)
    )
    open_first = add_trip(db, first, first_driver, now - _dt.timedelta(hours=1))
    open_second = add_trip(db, second, second_driver, now - _dt.timedelta(hours=2))

    def ids(**params):
        return [t["id"] for t in client.get("/api/trips", params=params).json()["items"]]

    assert ids(vehicle_id=first.id) == [open_first.id, closed.id]
    assert ids(driver_id=second_driver.id) == [open_second.id]
    assert ids(status="open") == [open_first.id, open_second.id]
    assert ids(status="closed") == [closed.id]
    assert ids(vehicle_id=first.id, status="open") == [open_first.id]
    # Un id 0 cuenta como «sin filtro».
    assert ids(vehicle_id=0) == [open_first.id, open_second.id, closed.id]
    assert ids(driver_id=0) == [open_first.id, open_second.id, closed.id]
    # Un id que no existe da una lista vacía, no un 404.
    assert ids(vehicle_id=999) == []


def test_trips_are_paged(client, db, login, on_duty):
    login()
    vehicle, driver = on_duty()
    now = utcnow()
    trips = [
        add_trip(db, vehicle, driver, now - _dt.timedelta(days=i + 1), now - _dt.timedelta(days=i))
        for i in range(5)
    ]

    page = client.get("/api/trips", params={"page": 2, "page_size": 2}).json()
    beyond = client.get("/api/trips", params={"page": 9, "page_size": 2}).json()

    assert [t["id"] for t in page["items"]] == [trips[2].id, trips[3].id]
    assert (page["total"], page["page"], page["page_size"]) == (5, 2, 2)
    assert (beyond["items"], beyond["total"]) == ([], 5)


@pytest.mark.parametrize(
    ("params", "loc"),
    [
        ({"status": "lost"}, ["query", "status"]),
        ({"page": 0}, ["query", "page"]),
        ({"page_size": 0}, ["query", "page_size"]),
        ({"page_size": 101}, ["query", "page_size"]),
        ({"vehicle_id": "x"}, ["query", "vehicle_id"]),
    ],
)
def test_bad_list_parameters_are_refused(client, login, params, loc):
    login()

    response = client.get("/api/trips", params=params)

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == loc


def open_manual(client, login, on_duty, **fields):
    login(role="fleet_manager")
    vehicle, driver = on_duty()
    trip = new_trip(client, vehicle, driver, **fields).json()
    return vehicle, trip


def test_closing_a_trip_sets_the_odometer_and_a_trip_reading(client, db, login, on_duty):
    vehicle, trip = open_manual(client, login, on_duty)
    arrived = (utcnow() + _dt.timedelta(hours=4)).isoformat()

    # Los campos de más se ignoran al cerrar.
    response = client.post(
        f"/api/trips/{trip['id']}/close",
        json={"arrived_at": arrived, "end_km": 120_205, "extra": 1},
    )

    assert response.status_code == 200
    closed = response.json()
    assert has_zone(closed["arrived_at"])
    assert (closed["end_km"], closed["distance_km"]) == (120_205, 205)
    db.expire_all()
    assert db.get(type(vehicle), vehicle.id).odometer_km == 120_205
    reading = db.query(OdometerReading).filter_by(source="trip").one()
    assert (reading.vehicle_id, reading.reading_km) == (vehicle.id, 120_205)
    assert reading.recorded_at == _dt.datetime.fromisoformat(arrived)


def test_a_trip_can_arrive_the_same_instant_it_left(client, login, on_duty):
    _, trip = open_manual(client, login, on_duty)

    response = client.post(
        f"/api/trips/{trip['id']}/close",
        json={"arrived_at": trip["departed_at"], "end_km": 120_000},
    )

    assert response.status_code == 200


def test_closing_an_unknown_trip(client, login):
    login(role="fleet_manager")

    response = client.post(
        "/api/trips/999/close", json={"arrived_at": utcnow().isoformat(), "end_km": 1}
    )

    assert (response.status_code, response.json()) == (404, {"detail": "Viaje no encontrado"})


def test_a_trip_closes_only_once(client, login, on_duty):
    _, trip = open_manual(client, login, on_duty)
    body = {"arrived_at": utcnow().isoformat(), "end_km": 120_100}
    client.post(f"/api/trips/{trip['id']}/close", json=body)

    response = client.post(f"/api/trips/{trip['id']}/close", json=body)

    assert (response.status_code, response.json()) == (
        409,
        {"detail": "El viaje ya está cerrado"},
    )


def test_a_trip_cannot_arrive_before_it_left(client, login, on_duty):
    _, trip = open_manual(client, login, on_duty)
    earlier = (utcnow() - _dt.timedelta(hours=1)).isoformat()

    response = client.post(
        f"/api/trips/{trip['id']}/close", json={"arrived_at": earlier, "end_km": 120_100}
    )

    assert (response.status_code, response.json()) == (
        409,
        {"detail": "La llegada no puede ser anterior a la salida"},
    )


@pytest.mark.parametrize(
    ("body", "loc"),
    [
        ({"end_km": 1}, ["body", "arrived_at"]),
        ({"arrived_at": "2026-03-01T10:00:00Z"}, ["body", "end_km"]),
        ({"arrived_at": "2026-03-01T10:00:00Z", "end_km": -1}, ["body", "end_km"]),
    ],
)
def test_a_bad_close_body_is_refused(client, login, body, loc):
    login(role="fleet_manager")

    response = client.post("/api/trips/1/close", json=body)

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == loc


# --- Errores conocidos (plan §8): fijan la regla nueva y hoy fallan. ---

ZONE_REQUIRED = "La fecha y hora debe incluir la zona horaria, por ejemplo -05:00"


@pytest.mark.xfail(strict=True, reason="plan §8.7: una salida sin zona horaria da 500")
def test_a_departure_without_a_time_zone_is_refused(client, login, on_duty):
    login(role="fleet_manager")
    vehicle, driver = on_duty()

    naive = utcnow().replace(tzinfo=None).isoformat()

    response = new_trip(client, vehicle, driver, departed_at=naive)

    assert response.status_code == 422
    error = response.json()["detail"][0]
    assert error["loc"] == ["body", "departed_at"]
    assert error["msg"].removeprefix("Value error, ") == ZONE_REQUIRED


@pytest.mark.xfail(strict=True, reason="plan §8.7: una llegada sin zona horaria da 500")
def test_an_arrival_without_a_time_zone_is_refused(client, login, on_duty):
    _, trip = open_manual(client, login, on_duty)

    response = client.post(
        f"/api/trips/{trip['id']}/close",
        json={"arrived_at": "2030-03-01T10:00:00", "end_km": 120_100},
    )

    assert response.status_code == 422
    error = response.json()["detail"][0]
    assert error["loc"] == ["body", "arrived_at"]
    assert error["msg"].removeprefix("Value error, ") == ZONE_REQUIRED


@pytest.mark.xfail(strict=True, reason="plan §8.17: cerrar a mano no compara end_km con start_km")
def test_closing_a_trip_cannot_wind_the_odometer_back(client, db, login, on_duty):
    vehicle, trip = open_manual(client, login, on_duty)

    response = client.post(
        f"/api/trips/{trip['id']}/close", json={"arrived_at": utcnow().isoformat(), "end_km": 5}
    )

    assert (response.status_code, response.json()) == (
        422,
        {"detail": "El kilometraje final no puede ser menor que el inicial"},
    )
    db.expire_all()
    assert db.get(type(vehicle), vehicle.id).odometer_km == 120_000


@pytest.mark.xfail(strict=True, reason="plan §8.18: cerrar a mano deja abiertos los incidentes")
def test_closing_a_trip_by_hand_clears_its_incidents(client, db, login, on_duty):
    login(role="fleet_manager")
    vehicle, _ = on_duty()
    trip = client.post(
        "/api/telemetry/departures",
        json={"vehicle_id": vehicle.id, "destination": "Loja"},
        headers=KEY,
    ).json()
    client.post(
        "/api/telemetry/events",
        json={"trip_id": trip["id"], "kind": "incident", "place": "Oña", "detail": "Derrumbe"},
        headers=KEY,
    )

    response = client.post(
        f"/api/trips/{trip['id']}/close",
        json={"arrived_at": (utcnow() + _dt.timedelta(minutes=1)).isoformat(), "end_km": 120_205},
    )

    assert response.status_code == 200
    db.expire_all()
    incident = db.query(TripEvent).filter_by(kind="incident").one()
    assert incident.cleared_at is not None


@pytest.mark.xfail(strict=True, reason="plan §8.19: se acepta un viaje sin carretera")
def test_a_trip_needs_a_road_between_its_cities(client, db, login, on_duty):
    login(role="fleet_manager")
    vehicle, driver = on_duty()

    response = new_trip(client, vehicle, driver, origin="Loja", destination="Machala")

    assert (response.status_code, response.json()) == (
        422,
        {"detail": "No hay carretera de Loja a Machala"},
    )
    assert db.query(Trip).count() == 0
