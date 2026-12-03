from datetime import datetime, timedelta

import pytest

from app.clock import local_today
from app.models import Assignment, Vehicle

VEHICLE = {
    "plate": "abc-1234",
    "make": "Chevrolet",
    "model": "NPR",
    "year": 2019,
    "type": "light_truck",
    "base": "Cuenca",
    "odometer_km": 182000,
}


@pytest.fixture
def logged_in(login):
    return login()


def test_create_vehicle_normalizes_the_plate(client, logged_in):
    response = client.post("/api/vehicles", json=VEHICLE)

    assert response.status_code == 201
    assert response.json()["plate"] == "ABC-1234"
    assert response.json()["status"] == "active"


@pytest.mark.parametrize("plate", ["AB-1234", "ABC1234", "ABC-12345", "123-ABCD"])
def test_rejects_badly_formatted_plates(client, logged_in, plate):
    response = client.post("/api/vehicles", json={**VEHICLE, "plate": plate})

    assert response.status_code == 422


def test_plate_must_be_unique(client, logged_in):
    client.post("/api/vehicles", json=VEHICLE)

    response = client.post("/api/vehicles", json={**VEHICLE, "plate": "ABC-1234"})

    assert response.status_code == 409


def test_plate_cannot_be_changed(client, logged_in):
    vehicle_id = client.post("/api/vehicles", json=VEHICLE).json()["id"]

    response = client.patch(f"/api/vehicles/{vehicle_id}", json={"plate": "XYZ-9999"})

    assert response.status_code == 422


def test_update_vehicle(client, logged_in):
    vehicle_id = client.post("/api/vehicles", json=VEHICLE).json()["id"]

    response = client.patch(f"/api/vehicles/{vehicle_id}", json={"status": "in_shop"})

    assert response.status_code == 200
    assert response.json()["status"] == "in_shop"


def test_retired_vehicles_only_show_when_filtering_by_that_status(client, logged_in):
    client.post("/api/vehicles", json=VEHICLE)
    client.post("/api/vehicles", json={**VEHICLE, "plate": "GBA-1001", "status": "retired"})

    default = client.get("/api/vehicles").json()
    retired = client.get("/api/vehicles", params={"status": "retired"}).json()

    assert [v["plate"] for v in default["items"]] == ["ABC-1234"]
    assert [v["plate"] for v in retired["items"]] == ["GBA-1001"]


def test_filters_combine(client, logged_in):
    client.post("/api/vehicles", json=VEHICLE)
    client.post("/api/vehicles", json={**VEHICLE, "plate": "GBA-1001", "base": "Guayaquil"})
    client.post(
        "/api/vehicles",
        json={**VEHICLE, "plate": "GBA-1002", "base": "Guayaquil", "type": "heavy_truck"},
    )

    response = client.get("/api/vehicles", params={"base": "Guayaquil", "type": "light_truck"})

    assert [v["plate"] for v in response.json()["items"]] == ["GBA-1001"]


def test_search_by_plate_make_or_model(client, logged_in):
    client.post("/api/vehicles", json=VEHICLE)
    client.post("/api/vehicles", json={**VEHICLE, "plate": "GBA-1001", "make": "Hino"})

    by_make = client.get("/api/vehicles", params={"q": "hino"}).json()
    by_plate = client.get("/api/vehicles", params={"q": "abc"}).json()

    assert [v["plate"] for v in by_make["items"]] == ["GBA-1001"]
    assert [v["plate"] for v in by_plate["items"]] == ["ABC-1234"]


def test_pagination(client, logged_in):
    for n in range(25):
        client.post("/api/vehicles", json={**VEHICLE, "plate": f"ABC-{1000 + n}"})

    first = client.get("/api/vehicles").json()
    last = client.get("/api/vehicles", params={"page": 3}).json()

    assert first["total"] == 25
    assert len(first["items"]) == 10
    assert len(last["items"]) == 5
    assert last["items"][0]["plate"] == "ABC-1020"


def test_vehicles_require_a_session(client):
    assert client.get("/api/vehicles").status_code == 401


def assert_utc(value: str) -> None:
    """Una fecha-hora de la API: existe y está en UTC. El formato exacto cambia en Node."""
    assert datetime.fromisoformat(value.replace("Z", "+00:00")).utcoffset() == timedelta(0)


def first_error(response) -> dict:
    assert response.status_code == 422
    return response.json()["detail"][0]


def custom_msg(error: dict) -> str:
    # En Node el prefijo de pydantic desaparece.
    return error["msg"].removeprefix("Value error, ")


def test_create_vehicle_returns_the_vehicle(client, logged_in):
    response = client.post("/api/vehicles", json=VEHICLE)

    body = response.json()
    assert_utc(body.pop("created_at"))
    assert body == {
        "id": body["id"],
        "plate": "ABC-1234",
        "make": "Chevrolet",
        "model": "NPR",
        "year": 2019,
        "type": "light_truck",
        "base": "Cuenca",
        "odometer_km": 182000,
        "status": "active",
    }


def test_badly_formatted_plate_message(client, logged_in):
    error = first_error(client.post("/api/vehicles", json={**VEHICLE, "plate": "AB-1"}))

    assert error["loc"] == ["body", "plate"]
    assert custom_msg(error) == "La placa debe tener el formato ABC-1234"


def test_the_plate_is_trimmed_before_checking(client, logged_in):
    response = client.post("/api/vehicles", json={**VEHICLE, "plate": "  gba-1001 "})

    assert response.status_code == 201
    assert response.json()["plate"] == "GBA-1001"


def test_duplicate_plate_message(client, logged_in):
    client.post("/api/vehicles", json=VEHICLE)

    response = client.post("/api/vehicles", json={**VEHICLE, "plate": " abc-1234"})

    assert response.status_code == 409
    assert response.json() == {"detail": "Ya existe un vehículo con la placa ABC-1234"}


@pytest.mark.parametrize("offset", [None, 2])
def test_year_out_of_range_on_create(client, logged_in, offset):
    year = 1989 if offset is None else local_today().year + offset

    error = first_error(client.post("/api/vehicles", json={**VEHICLE, "year": year}))

    assert error["loc"] == ["body", "year"]
    assert custom_msg(error) == "Año fuera de rango"


@pytest.mark.parametrize("offset", [None, 1])
def test_year_limits_are_inclusive(client, logged_in, offset):
    year = 1990 if offset is None else local_today().year + offset

    response = client.post("/api/vehicles", json={**VEHICLE, "year": year})

    assert response.status_code == 201
    assert response.json()["year"] == year


def test_year_out_of_range_on_update(client, logged_in):
    vehicle_id = client.post("/api/vehicles", json=VEHICLE).json()["id"]

    error = first_error(client.patch(f"/api/vehicles/{vehicle_id}", json={"year": 1989}))

    assert error["loc"] == ["body", "year"]
    assert custom_msg(error) == "Año fuera de rango"


@pytest.mark.parametrize(
    ("changes", "loc"),
    [
        ({"make": ""}, ["body", "make"]),
        ({"model": "x" * 61}, ["body", "model"]),
        ({"type": "car"}, ["body", "type"]),
        ({"base": "Quito"}, ["body", "base"]),
        ({"odometer_km": -1}, ["body", "odometer_km"]),
        ({"status": "lost"}, ["body", "status"]),
        ({"color": "rojo"}, ["body", "color"]),
    ],
)
def test_create_validates_each_field(client, logged_in, changes, loc):
    error = first_error(client.post("/api/vehicles", json={**VEHICLE, **changes}))

    assert error["loc"] == loc


def test_a_missing_field_is_reported(client, logged_in):
    body = {key: value for key, value in VEHICLE.items() if key != "make"}

    error = first_error(client.post("/api/vehicles", json=body))

    assert error["loc"] == ["body", "make"]


def test_get_a_vehicle(client, logged_in):
    created = client.post("/api/vehicles", json=VEHICLE).json()

    response = client.get(f"/api/vehicles/{created['id']}")

    assert response.status_code == 200
    assert response.json() == created


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("get", "/api/vehicles/999", None),
        ("patch", "/api/vehicles/999", {}),
        ("get", "/api/vehicles/999/odometer", None),
        ("post", "/api/vehicles/999/odometer", {"reading_km": 1}),
        ("get", "/api/vehicles/999/assignments", None),
    ],
)
def test_unknown_vehicle_is_404(client, logged_in, method, path, body):
    response = client.request(method, path, json=body)

    assert response.status_code == 404
    assert response.json() == {"detail": "Vehículo no encontrado"}


def test_the_vehicle_id_must_be_a_number(client, logged_in):
    error = first_error(client.get("/api/vehicles/abc"))

    assert error["loc"] == ["path", "vehicle_id"]


def test_an_empty_patch_changes_nothing(client, logged_in):
    created = client.post("/api/vehicles", json=VEHICLE).json()

    response = client.patch(f"/api/vehicles/{created['id']}", json={})

    assert response.status_code == 200
    assert response.json() == created


def test_patch_changes_every_editable_field(client, logged_in):
    vehicle_id = client.post("/api/vehicles", json=VEHICLE).json()["id"]
    changes = {
        "make": "Hino",
        "model": "Dutro",
        "year": 2022,
        "type": "heavy_truck",
        "base": "Guayaquil",
        "status": "out_of_service",
    }

    response = client.patch(f"/api/vehicles/{vehicle_id}", json=changes)

    assert {key: response.json()[key] for key in changes} == changes


def test_odometer_cannot_be_changed_with_patch(client, logged_in):
    vehicle_id = client.post("/api/vehicles", json=VEHICLE).json()["id"]

    error = first_error(client.patch(f"/api/vehicles/{vehicle_id}", json={"odometer_km": 5}))

    assert error["loc"] == ["body", "odometer_km"]


def test_filter_by_another_status(client, logged_in):
    client.post("/api/vehicles", json=VEHICLE)
    client.post("/api/vehicles", json={**VEHICLE, "plate": "GBA-1001", "status": "in_shop"})

    response = client.get("/api/vehicles", params={"status": "in_shop"})

    assert [v["plate"] for v in response.json()["items"]] == ["GBA-1001"]


def test_list_page_shape(client, logged_in):
    created = client.post("/api/vehicles", json=VEHICLE).json()

    response = client.get("/api/vehicles", params={"page_size": 5})

    assert response.json() == {"items": [created], "total": 1, "page": 1, "page_size": 5}


def test_a_page_past_the_end_is_empty(client, logged_in):
    client.post("/api/vehicles", json=VEHICLE)

    response = client.get("/api/vehicles", params={"page": 4})

    assert response.json() == {"items": [], "total": 1, "page": 4, "page_size": 10}


@pytest.mark.parametrize(
    ("params", "loc"),
    [
        ({"page": 0}, ["query", "page"]),
        ({"page_size": 0}, ["query", "page_size"]),
        ({"page_size": 101}, ["query", "page_size"]),
        ({"status": "x"}, ["query", "status"]),
        ({"base": "Quito"}, ["query", "base"]),
        ({"type": "car"}, ["query", "type"]),
    ],
)
def test_list_validates_the_query(client, logged_in, params, loc):
    error = first_error(client.get("/api/vehicles", params=params))

    assert error["loc"] == loc


def test_creating_a_vehicle_records_the_initial_reading(client, logged_in):
    vehicle_id = client.post("/api/vehicles", json=VEHICLE).json()["id"]

    response = client.get(f"/api/vehicles/{vehicle_id}/odometer")

    assert response.status_code == 200
    [reading] = response.json()
    assert_utc(reading.pop("recorded_at"))
    assert reading == {"id": reading["id"], "reading_km": 182000, "source": "initial"}


def test_a_manual_reading_updates_the_odometer(client, logged_in, frozen_at):
    frozen_at("2026-03-01T15:00:00Z")
    vehicle_id = client.post("/api/vehicles", json=VEHICLE).json()["id"]
    frozen_at("2026-03-01T16:00:00Z")

    response = client.post(f"/api/vehicles/{vehicle_id}/odometer", json={"reading_km": 183500})

    assert response.status_code == 201
    reading = response.json()
    assert_utc(reading.pop("recorded_at"))
    assert reading == {"id": reading["id"], "reading_km": 183500, "source": "manual"}
    assert client.get(f"/api/vehicles/{vehicle_id}").json()["odometer_km"] == 183500
    history = client.get(f"/api/vehicles/{vehicle_id}/odometer").json()
    assert [(r["reading_km"], r["source"]) for r in history] == [
        (183500, "manual"),
        (182000, "initial"),
    ]


def test_a_reading_with_its_own_time(client, logged_in, frozen_at):
    frozen_at("2026-03-01T15:00:00Z")
    vehicle_id = client.post("/api/vehicles", json=VEHICLE).json()["id"]

    response = client.post(
        f"/api/vehicles/{vehicle_id}/odometer",
        json={"reading_km": 183000, "recorded_at": "2026-03-01T12:00:00-05:00"},
    )

    assert response.status_code == 201
    [latest, _] = client.get(f"/api/vehicles/{vehicle_id}/odometer").json()
    assert latest["reading_km"] == 183000
    recorded_at = datetime.fromisoformat(latest["recorded_at"].replace("Z", "+00:00"))
    assert recorded_at == datetime.fromisoformat("2026-03-01T17:00:00+00:00")


@pytest.mark.xfail(strict=True, reason="plan §8.7: una fecha-hora sin zona da 500")
def test_a_reading_without_a_time_zone_is_refused(client, logged_in):
    vehicle_id = client.post("/api/vehicles", json=VEHICLE).json()["id"]

    response = client.post(
        f"/api/vehicles/{vehicle_id}/odometer",
        json={"reading_km": 183000, "recorded_at": "2026-03-01T12:00:00"},
    )

    assert response.status_code == 422
    error = response.json()["detail"][0]
    assert error["loc"] == ["body", "recorded_at"]
    assert error["msg"].removeprefix("Value error, ") == (
        "La fecha y hora debe incluir la zona horaria, por ejemplo -05:00"
    )


def test_the_same_reading_again_is_accepted(client, logged_in):
    vehicle_id = client.post("/api/vehicles", json=VEHICLE).json()["id"]

    response = client.post(f"/api/vehicles/{vehicle_id}/odometer", json={"reading_km": 182000})

    assert response.status_code == 201


def test_a_reading_below_the_previous_one_is_rejected(client, logged_in):
    vehicle_id = client.post("/api/vehicles", json=VEHICLE).json()["id"]

    response = client.post(f"/api/vehicles/{vehicle_id}/odometer", json={"reading_km": 181999})

    assert response.status_code == 422
    assert response.json() == {
        "detail": "La lectura no puede ser menor que la anterior (182000 km)"
    }
    assert client.get(f"/api/vehicles/{vehicle_id}").json()["odometer_km"] == 182000


def test_extra_fields_in_a_reading_are_ignored(client, logged_in):
    vehicle_id = client.post("/api/vehicles", json=VEHICLE).json()["id"]

    response = client.post(
        f"/api/vehicles/{vehicle_id}/odometer", json={"reading_km": 183000, "notes": "x"}
    )

    assert response.status_code == 201


def test_a_negative_reading_is_rejected(client, logged_in):
    vehicle_id = client.post("/api/vehicles", json=VEHICLE).json()["id"]

    error = first_error(
        client.post(f"/api/vehicles/{vehicle_id}/odometer", json={"reading_km": -1})
    )

    assert error["loc"] == ["body", "reading_km"]


def test_a_mechanic_sees_but_cannot_record_readings(client, login, db):
    vehicle = Vehicle(**{**VEHICLE, "plate": "ABC-1234"})
    db.add(vehicle)
    db.commit()
    login(role="mechanic")

    listed = client.get(f"/api/vehicles/{vehicle.id}/odometer")
    recorded = client.post(f"/api/vehicles/{vehicle.id}/odometer", json={"reading_km": 190000})

    assert listed.status_code == 200
    assert recorded.status_code == 403
    assert recorded.json() == {"detail": "No tiene permiso para esta acción"}


@pytest.mark.xfail(strict=True, reason="plan §8.2: editar vehículos exige admin o jefe de flota")
def test_a_mechanic_cannot_edit_vehicles(client, login, db):
    vehicle = Vehicle(**{**VEHICLE, "plate": "ABC-1234"})
    db.add(vehicle)
    db.commit()
    login(role="mechanic")

    response = client.patch(f"/api/vehicles/{vehicle.id}", json={"status": "in_shop"})

    assert response.status_code == 403
    assert response.json() == {"detail": "No tiene permiso para esta acción"}


@pytest.mark.xfail(strict=True, reason="plan §8.9: null en un campo del PATCH da 422")
@pytest.mark.parametrize("field", ["make", "model", "year", "type", "base", "status"])
def test_null_in_a_vehicle_patch_is_rejected(client, logged_in, field):
    vehicle_id = client.post("/api/vehicles", json=VEHICLE).json()["id"]

    error = first_error(client.patch(f"/api/vehicles/{vehicle_id}", json={field: None}))

    assert error["loc"] == ["body", field]
    assert custom_msg(error) == f"{field} no puede ser nulo"


@pytest.mark.xfail(
    strict=True, reason="plan §8.14: la búsqueda ignora mayúsculas y tildes y escapa comodines"
)
@pytest.mark.parametrize(("q", "found"), [("furgon", True), ("FURGÓ", True), ("%", False)])
def test_search_ignores_accents_and_wildcards(client, logged_in, q, found):
    client.post("/api/vehicles", json={**VEHICLE, "model": "Furgón"})
    client.post("/api/vehicles", json={**VEHICLE, "plate": "GBA-1001"})

    response = client.get("/api/vehicles", params={"q": q})

    plates = [v["plate"] for v in response.json()["items"]]
    assert plates == (["ABC-1234"] if found else [])


@pytest.mark.xfail(
    strict=True, reason="plan §8.16: la lectura se compara con la más reciente hasta su fecha"
)
def test_a_reading_cannot_be_below_the_latest_one(client, logged_in, frozen_at):
    frozen_at("2026-03-01T15:00:00Z")
    vehicle_id = client.post("/api/vehicles", json={**VEHICLE, "odometer_km": 1000}).json()["id"]
    frozen_at("2026-03-01T16:00:00Z")
    client.post(f"/api/vehicles/{vehicle_id}/odometer", json={"reading_km": 5000})
    frozen_at("2026-03-01T17:00:00Z")

    response = client.post(f"/api/vehicles/{vehicle_id}/odometer", json={"reading_km": 2500})

    assert response.status_code == 422
    assert response.json() == {"detail": "La lectura no puede ser menor que la anterior (5000 km)"}
    assert client.get(f"/api/vehicles/{vehicle_id}").json()["odometer_km"] == 5000


@pytest.mark.xfail(
    strict=True, reason="plan §8.16: una lectura atrasada no cambia el kilometraje actual"
)
def test_a_backdated_reading_is_kept_but_does_not_change_the_odometer(client, logged_in, frozen_at):
    frozen_at("2026-03-01T15:00:00Z")
    vehicle_id = client.post("/api/vehicles", json={**VEHICLE, "odometer_km": 1000}).json()["id"]
    frozen_at("2026-03-01T17:00:00Z")
    client.post(f"/api/vehicles/{vehicle_id}/odometer", json={"reading_km": 5000})

    response = client.post(
        f"/api/vehicles/{vehicle_id}/odometer",
        json={"reading_km": 3000, "recorded_at": "2026-03-01T16:00:00Z"},
    )

    assert response.status_code == 201
    history = client.get(f"/api/vehicles/{vehicle_id}/odometer").json()
    assert [r["reading_km"] for r in history] == [5000, 3000, 1000]
    assert client.get(f"/api/vehicles/{vehicle_id}").json()["odometer_km"] == 5000


@pytest.mark.xfail(
    strict=True,
    reason="plan §8.23: dar de baja un vehículo cierra su asignación con la fecha de hoy",
)
def test_retiring_a_vehicle_ends_its_assignment_today(client, logged_in, on_duty, db):
    vehicle, _ = on_duty()

    response = client.patch(f"/api/vehicles/{vehicle.id}", json={"status": "retired"})

    assert response.status_code == 200
    db.expire_all()
    assignment = db.query(Assignment).filter_by(vehicle_id=vehicle.id).one()
    assert assignment.ends_on == local_today()
