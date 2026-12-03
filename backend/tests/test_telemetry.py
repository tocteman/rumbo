from datetime import datetime, timedelta

import pytest

from app.clock import utcnow
from app.config import settings
from app.models import Trip, TripEvent, TripPosition

KEY = {"X-Device-Key": settings.device_key}


@pytest.fixture
def depart(client):
    def _depart(vehicle_id: int, destination: str = "Guayaquil"):
        return client.post(
            "/api/telemetry/departures",
            json={"vehicle_id": vehicle_id, "destination": destination},
            headers=KEY,
        )

    return _depart


def test_without_the_device_key_nothing_gets_in(client):
    assert client.get("/api/telemetry/state").status_code == 401
    wrong = {"X-Device-Key": "otra"}
    assert client.get("/api/telemetry/state", headers=wrong).status_code == 401


def test_a_departure_opens_the_trip_with_its_driver_and_cargo(client, db, on_duty, depart):
    vehicle, driver = on_duty()

    response = depart(vehicle.id, "Guayaquil")

    assert response.status_code == 201
    trip = response.json()
    assert (trip["origin"], trip["destination"]) == ("Cuenca", "Guayaquil")
    assert trip["driver_name"] == driver.full_name
    assert trip["cargo"] and trip["client"] and 0 < trip["weight_kg"] <= 12_000
    assert trip["km_total"] == 195
    event = db.query(TripEvent).one()
    assert (event.kind, event.place) == ("departed", "Cuenca")


def test_the_next_departure_leaves_from_where_the_last_trip_ended(client, on_duty, depart):
    vehicle, _ = on_duty()
    trip = depart(vehicle.id, "Machala").json()
    client.post("/api/telemetry/arrivals", json={"trip_id": trip["id"]}, headers=KEY)

    again = depart(vehicle.id, "Cuenca")

    assert again.status_code == 201
    assert again.json()["origin"] == "Machala"


def test_no_departure_without_a_road(on_duty, depart):
    vehicle, _ = on_duty()

    response = depart(vehicle.id, "Cuenca")

    assert response.status_code == 409


def test_no_departure_without_a_driver_today(db, on_duty, depart):
    vehicle, _ = on_duty()
    for assignment in vehicle_assignments(db, vehicle.id):
        db.delete(assignment)
    db.commit()

    response = depart(vehicle.id, "Loja")

    assert response.status_code == 409
    assert "conductor" in response.json()["detail"]


def test_a_truck_on_the_road_cannot_leave_again(on_duty, depart):
    vehicle, _ = on_duty()
    depart(vehicle.id, "Loja")

    assert depart(vehicle.id, "Azogues").status_code == 409


def test_positions_are_stored_and_never_in_the_future(client, db, on_duty, depart):
    vehicle, _ = on_duty()
    trip = depart(vehicle.id).json()

    response = client.post(
        "/api/telemetry/positions",
        json={
            "trip_id": trip["id"],
            "lat": -2.8,
            "lon": -79.2,
            "km": 40.5,
            "speed_kmh": 52,
            "recorded_at": (utcnow() + timedelta(hours=3)).isoformat(),
        },
        headers=KEY,
    )

    assert response.status_code == 204
    position = db.query(TripPosition).one()
    assert position.km == 40.5
    assert position.recorded_at <= utcnow()


def test_an_incident_stays_open_until_cleared(client, on_duty, depart):
    vehicle, _ = on_duty()
    trip = depart(vehicle.id).json()

    incident = client.post(
        "/api/telemetry/events",
        json={
            "trip_id": trip["id"],
            "kind": "incident",
            "place": "Molleturo",
            "detail": "Derrumbe",
            "delay_minutes": 25,
        },
        headers=KEY,
    ).json()

    state = client.get("/api/telemetry/state", headers=KEY).json()
    assert state["trips"][0]["incidents"][0]["id"] == incident["id"]
    assert incident["message"] == "ABC-1234 reporta derrumbe cerca de Molleturo, +25 min"

    cleared = client.post(
        "/api/telemetry/events",
        json={"trip_id": trip["id"], "kind": "incident_cleared", "incident_id": incident["id"]},
        headers=KEY,
    )
    assert cleared.status_code == 201
    assert cleared.json()["message"] == "ABC-1234: se despejó derrumbe cerca de Molleturo"
    state = client.get("/api/telemetry/state", headers=KEY).json()
    assert state["trips"][0]["incidents"] == []

    again = client.post(
        "/api/telemetry/events",
        json={"trip_id": trip["id"], "kind": "incident_cleared", "incident_id": incident["id"]},
        headers=KEY,
    )
    assert again.status_code == 409


def test_another_trips_incident_cannot_be_cleared(client, on_duty, depart):
    first, _ = on_duty()
    second, _ = on_duty(plate="XYZ-9876", cedula="0102030405")
    trip = depart(first.id).json()
    other = depart(second.id, "Loja").json()
    incident = client.post(
        "/api/telemetry/events",
        json={"trip_id": trip["id"], "kind": "incident", "detail": "Neblina"},
        headers=KEY,
    ).json()

    response = client.post(
        "/api/telemetry/events",
        json={"trip_id": other["id"], "kind": "incident_cleared", "incident_id": incident["id"]},
        headers=KEY,
    )

    assert response.status_code == 404


def test_arrival_closes_the_trip_and_its_incidents(client, db, on_duty, depart):
    vehicle, _ = on_duty()
    trip = depart(vehicle.id, "Azogues").json()
    client.post(
        "/api/telemetry/events",
        json={"trip_id": trip["id"], "kind": "incident", "detail": "Control policial"},
        headers=KEY,
    )

    response = client.post("/api/telemetry/arrivals", json={"trip_id": trip["id"]}, headers=KEY)

    assert response.status_code == 200
    assert response.json()["message"].startswith("ABC-1234 llegó a Azogues · 33 km en")
    db.expire_all()
    closed = db.get(Trip, trip["id"])
    assert closed.end_km == 120_033
    assert closed.vehicle.odometer_km == 120_033
    incident = db.query(TripEvent).filter_by(kind="incident").one()
    assert incident.cleared_at is not None
    assert (
        client.post(
            "/api/telemetry/arrivals", json={"trip_id": trip["id"]}, headers=KEY
        ).status_code
        == 409
    )


def test_positions_of_trips_that_ended_long_ago_are_pruned(client, db, on_duty, depart):
    vehicle, _ = on_duty()
    other, _ = on_duty(plate="XYZ-9876", cedula="0102030405")
    old = depart(vehicle.id, "Azogues").json()
    client.post(
        "/api/telemetry/positions",
        json={"trip_id": old["id"], "lat": -2.8, "lon": -78.9, "km": 10},
        headers=KEY,
    )
    client.post("/api/telemetry/arrivals", json={"trip_id": old["id"]}, headers=KEY)
    trip = db.get(Trip, old["id"])
    trip.departed_at -= timedelta(days=3)
    trip.arrived_at -= timedelta(days=3)
    db.commit()

    recent = depart(other.id, "Paute").json()
    client.post("/api/telemetry/arrivals", json={"trip_id": recent["id"]}, headers=KEY)

    assert db.query(TripPosition).count() == 0


def test_state_lists_idle_vehicles_where_they_are(client, on_duty, depart):
    vehicle, _ = on_duty()
    trip = depart(vehicle.id, "Loja").json()
    client.post("/api/telemetry/arrivals", json={"trip_id": trip["id"]}, headers=KEY)

    state = client.get("/api/telemetry/state", headers=KEY).json()

    assert state["trips"] == []
    idle = state["vehicles"][0]
    assert (idle["city"], idle["has_driver"]) == ("Loja", True)
    assert idle["last_arrived_at"] is not None


def vehicle_assignments(db, vehicle_id):
    from app.models import Assignment

    return db.query(Assignment).filter_by(vehicle_id=vehicle_id).all()


def test_the_device_api_is_not_redirected_from_bare_localhost():
    from fastapi.testclient import TestClient

    from app.main import app

    local = TestClient(app, base_url="http://127.0.0.1:8000")

    assert local.get("/api/health", follow_redirects=False).status_code == 307
    response = local.get("/api/telemetry/state", headers=KEY, follow_redirects=False)
    assert response.status_code == 200


# --- Fase 0: lo que hace hoy el GPS, antes del port. ---

BAD_KEY = "Clave de equipo no válida"


def has_zone(text: str) -> bool:
    # Solo que la fecha-hora traiga zona: el formato exacto cambia en Node (plan §5).
    return datetime.fromisoformat(text.replace("Z", "+00:00")).tzinfo is not None


def post(client, path, body):
    return client.post(f"/api/telemetry{path}", json=body, headers=KEY)


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", "/simulation"),
        ("GET", "/state"),
        ("POST", "/positions"),
        ("POST", "/events"),
        ("POST", "/departures"),
        ("POST", "/arrivals"),
    ],
)
@pytest.mark.parametrize("headers", [{}, {"X-Device-Key": ""}, {"X-Device-Key": "otra"}])
def test_every_device_route_needs_the_key(client, method, path, headers):
    # La clave se comprueba antes que el cuerpo: un cuerpo vacío da 401, no 422.
    response = client.request(method, f"/api/telemetry{path}", json={}, headers=headers)

    assert response.status_code == 401
    assert response.json() == {"detail": BAD_KEY}


def test_a_session_is_not_a_device_key(client, login):
    login(role="admin")

    response = client.get("/api/telemetry/state")

    assert (response.status_code, response.json()) == (401, {"detail": BAD_KEY})


def test_the_state_has_this_shape(client, db, on_duty, depart):
    vehicle, _ = on_duty()
    idle, _ = on_duty(plate="XYZ-9876", cedula="0102030405", base="Guayaquil")
    trip = depart(vehicle.id, "Loja").json()
    post(client, "/positions", {"trip_id": trip["id"], "lat": -3.1, "lon": -79.1, "km": 10.5})
    incident = post(
        client,
        "/events",
        {
            "trip_id": trip["id"],
            "kind": "incident",
            "place": "Oña",
            "detail": "Neblina densa",
            "delay_minutes": 10,
        },
    ).json()

    state = client.get("/api/telemetry/state", headers=KEY).json()

    assert has_zone(state["server_time"])
    [shown] = state["trips"]
    assert has_zone(shown.pop("departed_at"))
    assert has_zone(shown["incidents"][0].pop("occurred_at"))
    assert shown == {
        "id": trip["id"],
        "vehicle_id": vehicle.id,
        "plate": "ABC-1234",
        "vehicle_type": "heavy_truck",
        "base": "Cuenca",
        "origin": "Cuenca",
        "destination": "Loja",
        "km": 10.5,
        "incidents": [
            {
                "id": incident["id"],
                "place": "Oña",
                "detail": "Neblina densa",
                "delay_minutes": 10,
            }
        ],
    }
    assert state["vehicles"] == [
        {
            "id": idle.id,
            "plate": "XYZ-9876",
            "type": "heavy_truck",
            "base": "Guayaquil",
            "city": "Guayaquil",
            "has_driver": True,
            "last_arrived_at": None,
        }
    ]


def test_the_state_reports_the_last_position_or_none(client, db, on_duty, depart):
    vehicle, _ = on_duty()
    trip = depart(vehicle.id, "Loja").json()
    assert client.get("/api/telemetry/state", headers=KEY).json()["trips"][0]["km"] is None
    now = utcnow()
    for km, at in ((30, now - timedelta(minutes=1)), (20, now - timedelta(minutes=5))):
        post(
            client,
            "/positions",
            {"trip_id": trip["id"], "lat": -3, "lon": -79, "km": km, "recorded_at": at.isoformat()},
        )

    # La última por hora de registro, no por orden de llegada.
    assert client.get("/api/telemetry/state", headers=KEY).json()["trips"][0]["km"] == 30


def test_the_state_leaves_out_vehicles_that_are_not_active(client, db, on_duty):
    vehicle, _ = on_duty()
    vehicle.status = "in_shop"
    db.commit()

    assert client.get("/api/telemetry/state", headers=KEY).json()["vehicles"] == []


def test_the_state_uses_the_ecuador_date_for_the_driver(client, db, frozen_at, make_user):
    from datetime import date

    from app.models import Assignment, Driver, Vehicle

    # 02:30 UTC del 1 de marzo: en Ecuador todavía es el 28 de febrero.
    frozen_at("2026-03-01T02:30:00Z")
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
        license_expires_on=date(2030, 1, 1),
        base="Cuenca",
    )
    db.add_all([vehicle, driver])
    db.flush()
    db.add(Assignment(driver=driver, vehicle=vehicle, starts_on=date(2026, 3, 1)))
    db.commit()

    state = client.get("/api/telemetry/state", headers=KEY).json()
    departure = post(client, "/departures", {"vehicle_id": vehicle.id, "destination": "Loja"})

    assert state["vehicles"][0]["has_driver"] is False
    assert (departure.status_code, departure.json()) == (
        409,
        {"detail": "El vehículo ABC-1234 no tiene conductor asignado hoy"},
    )


def test_a_departure_has_this_shape(client, on_duty, depart):
    vehicle, _ = on_duty()

    trip = depart(vehicle.id, "Azogues").json()

    assert has_zone(trip.pop("departed_at")) and has_zone(trip.pop("eta"))
    assert trip.pop("client") and trip.pop("cargo") and trip.pop("weight_kg") > 0
    trip.pop("id")
    assert trip == {
        "vehicle_id": vehicle.id,
        "plate": "ABC-1234",
        "vehicle_type": "heavy_truck",
        "driver_name": "Marco Pesántez",
        "origin": "Cuenca",
        "destination": "Azogues",
        "km_done": 0.0,
        "km_total": 33,
        "lat": -2.897,
        "lon": -79.004,
        "speed_kmh": None,
        "last_seen_at": None,
        "near": "Cuenca",
        "incidents": [],
    }


def test_a_departure_starts_at_the_odometer(client, db, on_duty, depart):
    vehicle, _ = on_duty()

    trip = depart(vehicle.id, "Azogues").json()

    assert db.get(Trip, trip["id"]).start_km == 120_000
    event = db.query(TripEvent).one()
    assert (event.kind, event.place, event.detail) == ("departed", "Cuenca", "hacia Azogues")


def test_a_departure_needs_a_known_vehicle(depart):
    response = depart(999)

    assert (response.status_code, response.json()) == (404, {"detail": "Vehículo no encontrado"})


def test_a_departure_needs_a_road_from_where_the_truck_is(on_duty, depart):
    vehicle, _ = on_duty()

    same = depart(vehicle.id, "Cuenca")

    assert (same.status_code, same.json()) == (
        409,
        {"detail": "No hay carretera de Cuenca a Cuenca"},
    )


def test_a_departure_from_loja_only_goes_to_cuenca(client, on_duty, depart):
    vehicle, _ = on_duty()
    trip = depart(vehicle.id, "Loja").json()
    post(client, "/arrivals", {"trip_id": trip["id"]})

    response = depart(vehicle.id, "Machala")

    assert (response.status_code, response.json()) == (
        409,
        {"detail": "No hay carretera de Loja a Machala"},
    )


def test_departure_errors_have_these_texts(db, on_duty, depart):
    vehicle, _ = on_duty()
    for assignment in vehicle_assignments(db, vehicle.id):
        db.delete(assignment)
    db.commit()
    busy, _ = on_duty(plate="XYZ-9876", cedula="0102030405")
    depart(busy.id, "Loja")
    parked, _ = on_duty(plate="PBA-1111", cedula="0104567891")
    parked.status = "in_shop"
    db.commit()

    assert depart(vehicle.id, "Loja").json() == {
        "detail": "El vehículo ABC-1234 no tiene conductor asignado hoy"
    }
    assert depart(busy.id, "Azogues").json() == {
        "detail": "El vehículo XYZ-9876 ya está en un viaje"
    }
    assert depart(parked.id, "Loja").json() == {
        "detail": "El vehículo PBA-1111 no está disponible para viajar"
    }


@pytest.mark.parametrize(
    ("body", "loc"),
    [
        ({"vehicle_id": 1, "destination": "Quito"}, ["body", "destination"]),
        ({"destination": "Loja"}, ["body", "vehicle_id"]),
        ({"vehicle_id": 1, "destination": "Loja", "x": 1}, ["body", "x"]),
    ],
)
def test_a_bad_departure_body_is_refused(client, body, loc):
    response = post(client, "/departures", body)

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == loc


def test_positions_and_events_need_an_open_trip(client, on_duty, depart):
    vehicle, _ = on_duty()
    trip = depart(vehicle.id, "Azogues").json()
    post(client, "/arrivals", {"trip_id": trip["id"]})
    position = {"lat": -2.8, "lon": -79, "km": 1}
    event = {"kind": "passed", "place": "Challuabamba"}

    for path, body in (("/positions", position), ("/events", event), ("/arrivals", {})):
        unknown = post(client, path, {"trip_id": 999, **body})
        closed = post(client, path, {"trip_id": trip["id"], **body})
        assert (unknown.status_code, unknown.json()) == (404, {"detail": "Viaje no encontrado"})
        assert (closed.status_code, closed.json()) == (
            409,
            {"detail": "El viaje ya está cerrado"},
        )


def test_clearing_on_a_closed_trip_says_the_trip_is_closed(client, on_duty, depart):
    vehicle, _ = on_duty()
    trip = depart(vehicle.id, "Azogues").json()
    incident = post(client, "/events", {"trip_id": trip["id"], "kind": "incident"}).json()
    post(client, "/arrivals", {"trip_id": trip["id"]})

    response = post(
        client,
        "/events",
        {"trip_id": trip["id"], "kind": "incident_cleared", "incident_id": incident["id"]},
    )

    assert (response.status_code, response.json()) == (409, {"detail": "El viaje ya está cerrado"})


@pytest.mark.parametrize(
    ("body", "loc"),
    [
        ({"trip_id": 1, "lat": -91, "lon": 0, "km": 0}, ["body", "lat"]),
        ({"trip_id": 1, "lat": 0, "lon": 181, "km": 0}, ["body", "lon"]),
        ({"trip_id": 1, "lat": 0, "lon": 0, "km": -1}, ["body", "km"]),
        ({"trip_id": 1, "lat": 0, "lon": 0, "km": 0, "speed_kmh": -1}, ["body", "speed_kmh"]),
        ({"trip_id": 1, "lat": 0, "lon": 0}, ["body", "km"]),
        ({"trip_id": 1, "lat": 0, "lon": 0, "km": 0, "x": 1}, ["body", "x"]),
    ],
)
def test_a_bad_position_is_refused(client, body, loc):
    response = post(client, "/positions", body)

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == loc


def test_a_position_without_time_is_stamped_now(client, db, on_duty, depart, frozen_at):
    now = frozen_at("2026-12-02T15:00:00Z")
    vehicle, _ = on_duty()
    trip = depart(vehicle.id).json()

    response = post(
        client,
        "/positions",
        {"trip_id": trip["id"], "lat": -2.8, "lon": -79.2, "km": 40},
    )
    old = (now - timedelta(days=2)).isoformat()
    post(
        client,
        "/positions",
        {"trip_id": trip["id"], "lat": -2.8, "lon": -79.2, "km": 1, "recorded_at": old},
    )

    assert (response.status_code, response.content) == (204, b"")
    first, second = db.query(TripPosition).order_by(TripPosition.id)
    assert (first.recorded_at, first.speed_kmh) == (now, 0)
    # Una posición vieja, aun de antes de la salida, se guarda tal cual.
    assert second.recorded_at == now - timedelta(days=2)


@pytest.mark.parametrize(
    ("body", "loc"),
    [
        ({"trip_id": 1, "kind": "arrived"}, ["body", "kind"]),
        ({"trip_id": 1, "kind": "passed", "place": "x" * 61}, ["body", "place"]),
        ({"trip_id": 1, "kind": "passed", "detail": "x" * 201}, ["body", "detail"]),
        ({"trip_id": 1, "kind": "incident", "delay_minutes": -1}, ["body", "delay_minutes"]),
        ({"trip_id": 1, "kind": "incident", "delay_minutes": 1441}, ["body", "delay_minutes"]),
        ({"trip_id": 1, "kind": "passed", "x": 1}, ["body", "x"]),
    ],
)
def test_a_bad_event_is_refused(client, body, loc):
    response = post(client, "/events", body)

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == loc


def test_an_event_has_this_shape(client, on_duty, depart):
    vehicle, _ = on_duty()
    trip = depart(vehicle.id).json()

    response = post(
        client,
        "/events",
        {"trip_id": trip["id"], "kind": "passed", "place": "Molleturo", "delay_minutes": 30},
    )

    assert response.status_code == 201
    event = response.json()
    assert has_zone(event.pop("occurred_at"))
    event.pop("id")
    # La demora solo se guarda en los incidentes.
    assert event == {
        "trip_id": trip["id"],
        "plate": "ABC-1234",
        "kind": "passed",
        "place": "Molleturo",
        "detail": "",
        "delay_minutes": None,
        "message": "ABC-1234 pasó por Molleturo",
    }


def test_incident_messages(client, on_duty, depart):
    vehicle, _ = on_duty()
    trip = depart(vehicle.id).json()

    def incident(**fields):
        body = {"trip_id": trip["id"], "kind": "incident", **fields}
        return post(client, "/events", body).json()

    zero = incident(place="Durán", detail="Control policial", delay_minutes=0)
    empty = incident()

    assert zero["delay_minutes"] == 0
    assert zero["message"] == "ABC-1234 reporta control policial cerca de Durán"
    assert empty["message"] == "ABC-1234 reporta  cerca de "


def test_clearing_copies_the_place_and_detail_of_the_incident(client, db, on_duty, depart):
    vehicle, _ = on_duty()
    trip = depart(vehicle.id).json()
    incident = post(
        client,
        "/events",
        {"trip_id": trip["id"], "kind": "incident", "place": "Molleturo", "detail": "Derrumbe"},
    ).json()

    own = post(
        client,
        "/events",
        {
            "trip_id": trip["id"],
            "kind": "incident_cleared",
            "incident_id": incident["id"],
            "place": "Tres Cruces",
            "detail": "Vía abierta",
            "delay_minutes": 5,
        },
    ).json()

    assert (own["place"], own["detail"], own["delay_minutes"]) == (
        "Tres Cruces",
        "Vía abierta",
        None,
    )
    assert own["message"] == "ABC-1234: se despejó vía abierta cerca de Tres Cruces"


@pytest.mark.parametrize("which", ["none", "unknown", "not_an_incident"])
def test_clearing_needs_an_incident_of_the_trip(client, on_duty, depart, which):
    vehicle, _ = on_duty()
    trip = depart(vehicle.id).json()
    passed = post(client, "/events", {"trip_id": trip["id"], "kind": "passed"}).json()
    incident_id = {"none": None, "unknown": 999, "not_an_incident": passed["id"]}[which]

    response = post(
        client,
        "/events",
        {"trip_id": trip["id"], "kind": "incident_cleared", "incident_id": incident_id},
    )

    assert (response.status_code, response.json()) == (404, {"detail": "Incidente no encontrado"})


def test_an_incident_is_cleared_once(client, on_duty, depart):
    vehicle, _ = on_duty()
    trip = depart(vehicle.id).json()
    incident = post(client, "/events", {"trip_id": trip["id"], "kind": "incident"}).json()
    clear = {"trip_id": trip["id"], "kind": "incident_cleared", "incident_id": incident["id"]}
    post(client, "/events", clear)

    response = post(client, "/events", clear)

    assert (response.status_code, response.json()) == (
        409,
        {"detail": "El incidente ya estaba despejado"},
    )


def test_an_arrival_with_its_own_km(client, db, on_duty, depart):
    from app.models import OdometerReading

    vehicle, _ = on_duty()
    trip = depart(vehicle.id, "Azogues").json()

    response = post(client, "/arrivals", {"trip_id": trip["id"], "end_km": 120_040})

    assert response.status_code == 200
    event = response.json()
    assert has_zone(event.pop("occurred_at"))
    event.pop("id")
    assert event == {
        "trip_id": trip["id"],
        "plate": "ABC-1234",
        "kind": "arrived",
        "place": "Azogues",
        "detail": "",
        "delay_minutes": None,
        "message": "ABC-1234 llegó a Azogues · 40 km en 0 min",
    }
    db.expire_all()
    assert db.get(Trip, trip["id"]).end_km == 120_040
    assert db.get(type(vehicle), vehicle.id).odometer_km == 120_040
    reading = db.query(OdometerReading).filter_by(source="trip").one()
    assert reading.reading_km == 120_040


def test_the_arrival_message_counts_hours_and_minutes(client, db, on_duty, depart, frozen_at):
    now = frozen_at("2026-12-02T15:00:00Z")
    vehicle, _ = on_duty()
    trip = depart(vehicle.id, "Azogues").json()
    model = db.get(Trip, trip["id"])
    model.departed_at = now - timedelta(minutes=65)
    db.commit()

    event = post(client, "/arrivals", {"trip_id": trip["id"]}).json()

    assert event["message"] == "ABC-1234 llegó a Azogues · 33 km en 1 h 05 min"


def test_an_arrival_cannot_come_before_the_departure(client, db, on_duty, depart):
    vehicle, _ = on_duty()
    trip = depart(vehicle.id, "Azogues").json()
    model = db.get(Trip, trip["id"])
    model.departed_at = utcnow() + timedelta(hours=1)
    db.commit()

    response = post(client, "/arrivals", {"trip_id": trip["id"]})

    assert (response.status_code, response.json()) == (
        409,
        {"detail": "La llegada no puede ser anterior a la salida"},
    )


def test_a_bad_arrival_body_is_refused(client):
    for body, loc in (
        ({"trip_id": 1, "end_km": -1}, ["body", "end_km"]),
        ({"trip_id": 1, "x": 1}, ["body", "x"]),
        ({}, ["body", "trip_id"]),
    ):
        response = post(client, "/arrivals", body)
        assert response.status_code == 422
        assert response.json()["detail"][0]["loc"] == loc


def test_the_gps_publishes_event_then_trip_or_closed(client, on_duty, depart, monkeypatch):
    from app.api import telemetry as api

    published = []
    monkeypatch.setattr(api.broadcaster, "publish", lambda name, data: published.append(name))
    vehicle, _ = on_duty()

    trip = depart(vehicle.id, "Azogues").json()
    post(client, "/positions", {"trip_id": trip["id"], "lat": -2.8, "lon": -79, "km": 5})
    post(client, "/events", {"trip_id": trip["id"], "kind": "passed"})
    post(client, "/arrivals", {"trip_id": trip["id"]})

    assert published == ["event", "trip", "trip", "event", "trip", "event", "closed"]


# --- Errores conocidos (plan §8): fijan la regla nueva y hoy fallan. ---


@pytest.mark.xfail(strict=True, reason="plan §8.7: una posición sin zona horaria da 500")
def test_a_position_without_a_time_zone_is_refused(client, on_duty, depart):
    vehicle, _ = on_duty()
    trip = depart(vehicle.id).json()

    response = post(
        client,
        "/positions",
        {
            "trip_id": trip["id"],
            "lat": -2.8,
            "lon": -79.2,
            "km": 10,
            "recorded_at": utcnow().replace(tzinfo=None).isoformat(),
        },
    )

    assert response.status_code == 422
    error = response.json()["detail"][0]
    assert error["loc"] == ["body", "recorded_at"]
    assert error["msg"].removeprefix("Value error, ") == (
        "La fecha y hora debe incluir la zona horaria, por ejemplo -05:00"
    )


@pytest.mark.xfail(strict=True, reason="plan §8.17: la llegada del GPS no compara end_km")
def test_an_arrival_cannot_wind_the_odometer_back(client, db, on_duty, depart):
    vehicle, _ = on_duty()
    trip = depart(vehicle.id, "Azogues").json()

    response = post(client, "/arrivals", {"trip_id": trip["id"], "end_km": 5})

    assert (response.status_code, response.json()) == (
        422,
        {"detail": "El kilometraje final no puede ser menor que el inicial"},
    )
    db.expire_all()
    assert db.get(Trip, trip["id"]).arrived_at is None
    assert db.get(type(vehicle), vehicle.id).odometer_km == 120_000
