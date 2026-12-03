from datetime import datetime, timedelta

import pytest

from app.clock import local_today
from app.models import Assignment

DRIVER = {
    "first_name": "Marco",
    "last_name": "Pesántez",
    "cedula": "0103456786",
    "phone": "0991234567",
    "license_type": "E",
    "license_expires_on": "2029-05-31",
    "base": "Cuenca",
}


@pytest.fixture
def manager(login):
    return login(role="fleet_manager")


def test_create_driver(client, manager):
    response = client.post("/api/drivers", json=DRIVER)

    assert response.status_code == 201
    body = response.json()
    assert body["full_name"] == "Marco Pesántez"
    assert body["active"] is True


def test_rejects_invalid_cedula(client, manager):
    response = client.post("/api/drivers", json={**DRIVER, "cedula": "0103456787"})

    assert response.status_code == 422
    error = response.json()["detail"][0]
    assert error["loc"] == ["body", "cedula"]
    assert error["msg"].removeprefix("Value error, ") == "Cédula inválida"


def test_cedula_must_be_unique(client, manager):
    client.post("/api/drivers", json=DRIVER)

    response = client.post("/api/drivers", json={**DRIVER, "first_name": "Otro"})

    assert response.status_code == 409
    assert response.json() == {"detail": "Ya existe un conductor con la cédula 0103456786"}


@pytest.mark.parametrize("license_type", ["A", "B", "D", "e"])
def test_only_professional_licenses_c_and_e(client, manager, license_type):
    response = client.post("/api/drivers", json={**DRIVER, "license_type": license_type})

    assert response.status_code == 422


def test_update_driver(client, manager):
    driver_id = client.post("/api/drivers", json=DRIVER).json()["id"]

    response = client.patch(
        f"/api/drivers/{driver_id}",
        json={"phone": "0987654321", "license_expires_on": "2031-01-15"},
    )

    assert response.json()["phone"] == "0987654321"
    assert response.json()["license_expires_on"] == "2031-01-15"


def test_cannot_take_another_drivers_cedula(client, manager):
    client.post("/api/drivers", json=DRIVER)
    other_id = client.post("/api/drivers", json={**DRIVER, "cedula": "0908765431"}).json()["id"]

    response = client.patch(f"/api/drivers/{other_id}", json={"cedula": "0103456786"})

    assert response.status_code == 409
    assert response.json() == {"detail": "Ya existe un conductor con la cédula 0103456786"}


def test_list_hides_inactive_drivers_unless_asked(client, manager):
    client.post("/api/drivers", json=DRIVER)
    client.post("/api/drivers", json={**DRIVER, "cedula": "0908765431", "active": False})

    active_only = client.get("/api/drivers").json()["items"]
    everyone = client.get("/api/drivers", params={"include_inactive": True}).json()["items"]

    assert [d["cedula"] for d in active_only] == ["0103456786"]
    assert len(everyone) == 2


def test_search_by_name_or_cedula(client, manager):
    client.post("/api/drivers", json=DRIVER)
    client.post("/api/drivers", json={**DRIVER, "cedula": "0908765431", "first_name": "Andrés"})

    by_name = client.get("/api/drivers", params={"q": "andr"}).json()["items"]
    by_cedula = client.get("/api/drivers", params={"q": "01034"}).json()["items"]

    assert [d["first_name"] for d in by_name] == ["Andrés"]
    assert [d["first_name"] for d in by_cedula] == ["Marco"]


def test_list_is_paginated(client, manager):
    client.post("/api/drivers", json=DRIVER)
    client.post("/api/drivers", json={**DRIVER, "cedula": "0908765431", "last_name": "Zúñiga"})

    first = client.get("/api/drivers", params={"page_size": 1}).json()
    second = client.get("/api/drivers", params={"page_size": 1, "page": 2}).json()

    assert first["total"] == 2
    assert [d["cedula"] for d in first["items"]] == ["0103456786"]
    assert [d["cedula"] for d in second["items"]] == ["0908765431"]


def test_mechanic_can_see_but_not_create_drivers(client, login):
    login(role="mechanic")

    assert client.get("/api/drivers").status_code == 200
    assert client.post("/api/drivers", json=DRIVER).status_code == 403


def first_error(response) -> dict:
    assert response.status_code == 422
    return response.json()["detail"][0]


def test_create_driver_returns_the_driver(client, manager):
    response = client.post("/api/drivers", json=DRIVER)

    body = response.json()
    created_at = body.pop("created_at")
    assert datetime.fromisoformat(created_at.replace("Z", "+00:00")).utcoffset() == timedelta(0)
    assert body == {
        "id": body["id"],
        "first_name": "Marco",
        "last_name": "Pesántez",
        "full_name": "Marco Pesántez",
        "cedula": "0103456786",
        "phone": "0991234567",
        "license_type": "E",
        "license_expires_on": "2029-05-31",
        "base": "Cuenca",
        "active": True,
    }


def test_the_cedula_is_trimmed(client, manager):
    response = client.post("/api/drivers", json={**DRIVER, "cedula": " 0103456786 "})

    assert response.status_code == 201
    assert response.json()["cedula"] == "0103456786"


def test_the_phone_is_optional(client, manager):
    body = {key: value for key, value in DRIVER.items() if key != "phone"}

    response = client.post("/api/drivers", json=body)

    assert response.json()["phone"] == ""


@pytest.mark.parametrize(
    ("changes", "loc"),
    [
        ({"first_name": ""}, ["body", "first_name"]),
        ({"last_name": "x" * 81}, ["body", "last_name"]),
        ({"phone": "0" * 21}, ["body", "phone"]),
        ({"license_expires_on": "31/05/2029"}, ["body", "license_expires_on"]),
        ({"base": "Quito"}, ["body", "base"]),
        ({"apodo": "Flaco"}, ["body", "apodo"]),
    ],
)
def test_create_validates_each_field(client, manager, changes, loc):
    error = first_error(client.post("/api/drivers", json={**DRIVER, **changes}))

    assert error["loc"] == loc


def test_get_a_driver(client, manager):
    created = client.post("/api/drivers", json=DRIVER).json()

    response = client.get(f"/api/drivers/{created['id']}")

    assert response.status_code == 200
    assert response.json() == created


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("get", "/api/drivers/999", None),
        ("patch", "/api/drivers/999", {}),
        ("get", "/api/drivers/999/assignments", None),
    ],
)
def test_unknown_driver_is_404(client, manager, method, path, body):
    response = client.request(method, path, json=body)

    assert response.status_code == 404
    assert response.json() == {"detail": "Conductor no encontrado"}


def test_the_driver_id_must_be_a_number(client, manager):
    error = first_error(client.get("/api/drivers/abc"))

    assert error["loc"] == ["path", "driver_id"]


def test_a_driver_keeps_their_own_cedula(client, manager):
    driver_id = client.post("/api/drivers", json=DRIVER).json()["id"]

    response = client.patch(f"/api/drivers/{driver_id}", json={"cedula": "0103456786"})

    assert response.status_code == 200


def test_patch_rejects_an_invalid_cedula(client, manager):
    driver_id = client.post("/api/drivers", json=DRIVER).json()["id"]

    error = first_error(client.patch(f"/api/drivers/{driver_id}", json={"cedula": "123"}))

    assert error["loc"] == ["body", "cedula"]
    assert error["msg"].removeprefix("Value error, ") == "Cédula inválida"


def test_an_empty_patch_changes_nothing(client, manager):
    created = client.post("/api/drivers", json=DRIVER).json()

    response = client.patch(f"/api/drivers/{created['id']}", json={})

    assert response.status_code == 200
    assert response.json() == created


def test_filter_by_base(client, manager):
    client.post("/api/drivers", json=DRIVER)
    client.post("/api/drivers", json={**DRIVER, "cedula": "0908765431", "base": "Guayaquil"})

    response = client.get("/api/drivers", params={"base": "Guayaquil"})

    assert [d["cedula"] for d in response.json()["items"]] == ["0908765431"]


@pytest.mark.parametrize(
    ("params", "loc"),
    [
        ({"page": 0}, ["query", "page"]),
        ({"page_size": 101}, ["query", "page_size"]),
        ({"base": "Quito"}, ["query", "base"]),
        ({"include_inactive": "maybe"}, ["query", "include_inactive"]),
    ],
)
def test_list_validates_the_query(client, manager, params, loc):
    error = first_error(client.get("/api/drivers", params=params))

    assert error["loc"] == loc


def test_a_page_past_the_end_is_empty(client, manager):
    client.post("/api/drivers", json=DRIVER)

    response = client.get("/api/drivers", params={"page": 3})

    assert response.json() == {"items": [], "total": 1, "page": 3, "page_size": 10}


def test_a_mechanic_cannot_edit_drivers(client, login, db):
    from app.models import Driver

    driver = Driver(
        first_name="Marco",
        last_name="Pesántez",
        cedula="0103456786",
        license_type="E",
        license_expires_on=local_today(),
        base="Cuenca",
    )
    db.add(driver)
    db.commit()
    login(role="mechanic")

    response = client.patch(f"/api/drivers/{driver.id}", json={"phone": "099"})

    assert response.status_code == 403
    assert response.json() == {"detail": "No tiene permiso para esta acción"}


@pytest.mark.xfail(strict=True, reason="plan §8.9: null en un campo del PATCH da 422")
@pytest.mark.parametrize(
    "field",
    [
        "first_name",
        "last_name",
        "cedula",
        "phone",
        "license_type",
        "license_expires_on",
        "base",
        "active",
    ],
)
def test_null_in_a_driver_patch_is_rejected(client, manager, field):
    driver_id = client.post("/api/drivers", json=DRIVER).json()["id"]

    error = first_error(client.patch(f"/api/drivers/{driver_id}", json={field: None}))

    assert error["loc"] == ["body", field]
    assert error["msg"].removeprefix("Value error, ") == f"{field} no puede ser nulo"


@pytest.mark.xfail(strict=True, reason="plan §8.12: los booleanos solo aceptan true y false")
@pytest.mark.parametrize("value", ["yes", "0"])
def test_active_only_accepts_true_or_false(client, manager, value):
    error = first_error(client.post("/api/drivers", json={**DRIVER, "active": value}))

    assert error["loc"] == ["body", "active"]
    assert error["msg"].removeprefix("Value error, ") == "active debe ser true o false"


@pytest.mark.xfail(
    strict=True, reason="plan §8.14: la búsqueda ignora mayúsculas y tildes y escapa comodines"
)
@pytest.mark.parametrize(("q", "found"), [("pesantez", True), ("PESÁ", True), ("%", False)])
def test_search_ignores_accents_and_wildcards(client, manager, q, found):
    client.post("/api/drivers", json=DRIVER)
    client.post("/api/drivers", json={**DRIVER, "cedula": "0908765431", "last_name": "Zúñiga"})

    response = client.get("/api/drivers", params={"q": q})

    cedulas = [d["cedula"] for d in response.json()["items"]]
    assert cedulas == (["0103456786"] if found else [])


@pytest.mark.xfail(
    strict=True,
    reason="plan §8.23: desactivar un conductor cierra su asignación con la fecha de hoy",
)
def test_deactivating_a_driver_ends_their_assignment_today(client, manager, on_duty, db):
    _, driver = on_duty()

    response = client.patch(f"/api/drivers/{driver.id}", json={"active": False})

    assert response.status_code == 200
    db.expire_all()
    assignment = db.query(Assignment).filter_by(driver_id=driver.id).one()
    assert assignment.ends_on == local_today()
