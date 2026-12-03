from datetime import date

import pytest

from app.models import Driver, Vehicle


@pytest.fixture
def manager(login):
    return login(role="fleet_manager")


@pytest.fixture
def make_vehicle(db):
    def _make_vehicle(plate="ABC-1234", type="light_truck", status="active") -> Vehicle:
        vehicle = Vehicle(
            plate=plate,
            make="Chevrolet",
            model="NPR",
            year=2020,
            type=type,
            base="Cuenca",
            odometer_km=100000,
            status=status,
        )
        db.add(vehicle)
        db.commit()
        return vehicle

    return _make_vehicle


@pytest.fixture
def make_driver(db):
    def _make_driver(cedula="0103456786", license_type="C", active=True) -> Driver:
        driver = Driver(
            first_name="Marco",
            last_name="Pesántez",
            cedula=cedula,
            license_type=license_type,
            license_expires_on=date(2030, 1, 1),
            base="Cuenca",
            active=active,
        )
        db.add(driver)
        db.commit()
        return driver

    return _make_driver


def assign(client, driver, vehicle, starts_on="2026-08-01"):
    return client.post(
        "/api/assignments",
        json={"driver_id": driver.id, "vehicle_id": vehicle.id, "starts_on": starts_on},
    )


def test_assign_a_driver(client, manager, make_driver, make_vehicle):
    driver, vehicle = make_driver(), make_vehicle()

    response = assign(client, driver, vehicle)

    assert response.status_code == 201
    body = response.json()
    assert body["driver_name"] == "Marco Pesántez"
    assert body["plate"] == "ABC-1234"
    assert body["ends_on"] is None


def test_new_driver_closes_the_previous_assignment(client, manager, make_driver, make_vehicle):
    vehicle = make_vehicle()
    first, second = make_driver("0103456786"), make_driver("0908765431")
    assign(client, first, vehicle, "2026-08-01")

    assign(client, second, vehicle, "2026-08-15")

    history = client.get(f"/api/vehicles/{vehicle.id}/assignments").json()
    assert [(a["driver_id"], a["ends_on"]) for a in history] == [
        (second.id, None),
        (first.id, "2026-08-15"),
    ]


def test_driver_cannot_have_two_vehicles(client, manager, make_driver, make_vehicle):
    driver = make_driver()
    assign(client, driver, make_vehicle("ABC-1234"))

    response = assign(client, driver, make_vehicle("ABC-5678"))

    assert response.status_code == 409
    assert response.json() == {"detail": "El conductor ya está asignado al vehículo ABC-1234"}


def test_heavy_truck_requires_license_e(client, manager, make_driver, make_vehicle):
    truck = make_vehicle(type="heavy_truck")

    with_c = assign(client, make_driver("0103456786", license_type="C"), truck)
    with_e = assign(client, make_driver("0908765431", license_type="E"), truck)

    assert with_c.status_code == 409
    assert with_c.json()["detail"] == "Un camión pesado requiere licencia tipo E"
    assert with_e.status_code == 201


def test_inactive_driver_cannot_be_assigned(client, manager, make_driver, make_vehicle):
    response = assign(client, make_driver(active=False), make_vehicle())

    assert response.status_code == 409
    assert response.json() == {"detail": "El conductor está inactivo"}


def test_retired_vehicle_cannot_be_assigned(client, manager, make_driver, make_vehicle):
    response = assign(client, make_driver(), make_vehicle(status="retired"))

    assert response.status_code == 409
    assert response.json() == {"detail": "El vehículo está dado de baja"}


def test_cannot_start_before_the_current_assignment(client, manager, make_driver, make_vehicle):
    vehicle = make_vehicle()
    assign(client, make_driver("0103456786"), vehicle, "2026-08-10")

    response = assign(client, make_driver("0908765431"), vehicle, "2026-08-01")

    assert response.status_code == 409
    assert response.json() == {
        "detail": "La fecha es anterior a la asignación vigente del vehículo"
    }


def test_end_an_assignment(client, manager, make_driver, make_vehicle):
    driver, vehicle = make_driver(), make_vehicle()
    assignment_id = assign(client, driver, vehicle, "2026-08-01").json()["id"]

    response = client.post(f"/api/assignments/{assignment_id}/end", json={"ends_on": "2026-08-20"})

    assert response.json()["ends_on"] == "2026-08-20"
    # Ya libre: se le puede asignar otro vehículo.
    assert assign(client, driver, make_vehicle("ABC-5678"), "2026-08-21").status_code == 201


def test_driver_history(client, manager, make_driver, make_vehicle):
    driver = make_driver()
    first_id = assign(client, driver, make_vehicle("ABC-1234"), "2026-08-01").json()["id"]
    client.post(f"/api/assignments/{first_id}/end", json={"ends_on": "2026-08-05"})
    assign(client, driver, make_vehicle("ABC-5678"), "2026-08-06")

    history = client.get(f"/api/drivers/{driver.id}/assignments").json()

    assert [a["plate"] for a in history] == ["ABC-5678", "ABC-1234"]


def test_mechanic_cannot_assign(client, login, make_driver, make_vehicle):
    login(role="mechanic")

    assert assign(client, make_driver(), make_vehicle()).status_code == 403


def test_on_a_handover_day_the_new_driver_is_the_one_assigned(db, make_driver, make_vehicle):
    from app.services.assignments import assign as assign_driver
    from app.services.assignments import assignment_on

    vehicle = make_vehicle()
    first, second = make_driver("0103456786"), make_driver("0908765431")
    assign_driver(db, first, vehicle, date(2026, 10, 1))
    db.commit()
    assign_driver(db, second, vehicle, date(2026, 10, 9))
    db.commit()

    assert assignment_on(db, vehicle.id, date(2026, 10, 9)).driver_id == second.id
    assert assignment_on(db, vehicle.id, date(2026, 10, 8)).driver_id == first.id


def test_the_assignment_shape(client, manager, make_driver, make_vehicle):
    driver, vehicle = make_driver(), make_vehicle()

    response = assign(client, driver, vehicle)

    body = response.json()
    assert body == {
        "id": body["id"],
        "driver_id": driver.id,
        "driver_name": "Marco Pesántez",
        "vehicle_id": vehicle.id,
        "plate": "ABC-1234",
        "starts_on": "2026-08-01",
        "ends_on": None,
    }


def test_the_driver_is_looked_up_before_the_vehicle(client, manager):
    response = client.post("/api/assignments", json={"driver_id": 998, "vehicle_id": 999})

    assert response.status_code == 404
    assert response.json() == {"detail": "Conductor no encontrado"}


def test_unknown_vehicle_on_assign(client, manager, make_driver):
    response = client.post(
        "/api/assignments", json={"driver_id": make_driver().id, "vehicle_id": 999}
    )

    assert response.status_code == 404
    assert response.json() == {"detail": "Vehículo no encontrado"}


def test_the_driver_is_already_assigned_to_this_vehicle(client, manager, make_driver, make_vehicle):
    driver, vehicle = make_driver(), make_vehicle()
    assign(client, driver, vehicle, "2026-08-01")

    response = assign(client, driver, vehicle, "2026-08-10")

    assert response.status_code == 409
    assert response.json() == {"detail": "El conductor ya está asignado a este vehículo"}


def test_a_handover_on_the_same_start_day_is_allowed(client, manager, make_driver, make_vehicle):
    vehicle = make_vehicle()
    first = assign(client, make_driver("0103456786"), vehicle, "2026-08-01").json()

    response = assign(client, make_driver("0908765431"), vehicle, "2026-08-01")

    assert response.status_code == 201
    history = client.get(f"/api/vehicles/{vehicle.id}/assignments").json()
    assert [(a["id"], a["starts_on"], a["ends_on"]) for a in history] == [
        (response.json()["id"], "2026-08-01", None),
        (first["id"], "2026-08-01", "2026-08-01"),
    ]


def test_extra_fields_on_assign_are_ignored(client, manager, make_driver, make_vehicle):
    driver, vehicle = make_driver(), make_vehicle()

    response = client.post(
        "/api/assignments",
        json={"driver_id": driver.id, "vehicle_id": vehicle.id, "notes": "relevo"},
    )

    assert response.status_code == 201


@pytest.mark.parametrize(
    ("body", "loc"),
    [
        ({"vehicle_id": 1}, ["body", "driver_id"]),
        ({"driver_id": "x", "vehicle_id": 1}, ["body", "driver_id"]),
        ({"driver_id": 1, "vehicle_id": 1, "starts_on": "2026-13-01"}, ["body", "starts_on"]),
    ],
)
def test_assign_validates_the_body(client, manager, body, loc):
    response = client.post("/api/assignments", json=body)

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == loc


def test_starts_today_in_ecuador_by_default(client, manager, make_driver, make_vehicle, frozen_at):
    # 21:30 en Ecuador del 28 de febrero; en UTC ya es 1 de marzo.
    frozen_at("2026-03-01T02:30:00Z")
    driver, vehicle = make_driver(), make_vehicle()

    response = client.post(
        "/api/assignments", json={"driver_id": driver.id, "vehicle_id": vehicle.id}
    )

    assert response.json()["starts_on"] == "2026-02-28"


def test_ends_today_in_ecuador_by_default(client, manager, make_driver, make_vehicle, frozen_at):
    assignment_id = assign(client, make_driver(), make_vehicle(), "2026-02-01").json()["id"]
    frozen_at("2026-03-01T02:30:00Z")

    response = client.post(f"/api/assignments/{assignment_id}/end", json={})

    assert response.status_code == 200
    assert response.json()["ends_on"] == "2026-02-28"


def test_ending_needs_a_body(client, manager, make_driver, make_vehicle):
    assignment_id = assign(client, make_driver(), make_vehicle()).json()["id"]

    response = client.post(f"/api/assignments/{assignment_id}/end")

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == ["body"]


def test_unknown_assignment_cannot_be_ended(client, manager):
    response = client.post("/api/assignments/999/end", json={})

    assert response.status_code == 404
    assert response.json() == {"detail": "Asignación no encontrada"}


def test_an_assignment_cannot_end_twice(client, manager, make_driver, make_vehicle):
    assignment_id = assign(client, make_driver(), make_vehicle()).json()["id"]
    client.post(f"/api/assignments/{assignment_id}/end", json={"ends_on": "2026-08-20"})

    response = client.post(f"/api/assignments/{assignment_id}/end", json={"ends_on": "2026-08-21"})

    assert response.status_code == 409
    assert response.json() == {"detail": "La asignación ya terminó"}


def test_an_assignment_cannot_end_before_it_starts(client, manager, make_driver, make_vehicle):
    assignment_id = assign(client, make_driver(), make_vehicle(), "2026-08-10").json()["id"]

    response = client.post(f"/api/assignments/{assignment_id}/end", json={"ends_on": "2026-08-09"})

    assert response.status_code == 409
    assert response.json() == {"detail": "La fecha de fin es anterior al inicio"}


def test_an_assignment_can_end_the_day_it_starts(client, manager, make_driver, make_vehicle):
    assignment_id = assign(client, make_driver(), make_vehicle(), "2026-08-10").json()["id"]

    response = client.post(f"/api/assignments/{assignment_id}/end", json={"ends_on": "2026-08-10"})

    assert response.json()["ends_on"] == "2026-08-10"


def test_a_mechanic_sees_histories_but_cannot_end_assignments(
    client, login, make_driver, make_vehicle, db
):
    from app.services.assignments import assign as assign_driver

    driver, vehicle = make_driver(), make_vehicle()
    assignment = assign_driver(db, driver, vehicle, date(2026, 8, 1))
    db.commit()
    login(role="mechanic")

    assert client.get(f"/api/vehicles/{vehicle.id}/assignments").status_code == 200
    assert client.get(f"/api/drivers/{driver.id}/assignments").status_code == 200
    response = client.post(f"/api/assignments/{assignment.id}/end", json={})
    assert response.status_code == 403
    assert response.json() == {"detail": "No tiene permiso para esta acción"}


def test_histories_are_newest_first_with_ties_by_id(client, manager, make_driver, make_vehicle):
    vehicle = make_vehicle()
    first = assign(client, make_driver("0103456786"), vehicle, "2026-08-01").json()
    second = assign(client, make_driver("0908765431"), vehicle, "2026-08-01").json()

    history = client.get(f"/api/vehicles/{vehicle.id}/assignments").json()

    assert [a["id"] for a in history] == [second["id"], first["id"]]
