import pytest

from app.models import Vehicle

VEHICLE = {
    "plate": "ABC-1234",
    "make": "Hino",
    "model": "Dutro 300",
    "year": 2021,
    "type": "light_truck",
    "base": "Guayaquil",
    "odometer_km": 90000,
}


@pytest.fixture
def vehicle(db) -> Vehicle:
    vehicle = Vehicle(**VEHICLE)
    db.add(vehicle)
    db.commit()
    return vehicle


def test_me_includes_the_role(client, login):
    login(role="mechanic")

    assert client.get("/api/auth/me").json()["role"] == "mechanic"


@pytest.mark.parametrize("role", ["admin", "fleet_manager"])
def test_admins_and_fleet_managers_can_create_vehicles(client, login, role):
    login(role=role)

    assert client.post("/api/vehicles", json=VEHICLE).status_code == 201


def test_mechanic_cannot_create_vehicles(client, login):
    login(role="mechanic")

    response = client.post("/api/vehicles", json=VEHICLE)

    assert response.status_code == 403
    assert response.json()["detail"] == "No tiene permiso para esta acción"


def test_mechanic_can_list_vehicles(client, login, vehicle):
    login(role="mechanic")

    assert client.get("/api/vehicles").status_code == 200


def test_mechanic_cannot_create_maintenance_plans(client, login, vehicle):
    login(role="mechanic")

    response = client.post(
        f"/api/maintenance/vehicles/{vehicle.id}/plans", json={"kind": "oil", "interval_km": 5000}
    )

    assert response.status_code == 403


def test_mechanic_can_register_maintenance(client, login, vehicle):
    login(role="mechanic")
    plan_id = _create_plan(vehicle)

    response = client.post(
        "/api/maintenance/records",
        json={
            "plan_id": plan_id,
            "performed_on": "2026-04-20",
            "odometer_km": 91000,
            "shop": "Taller interno",
            "cost_usd": 85,
        },
    )

    assert response.status_code == 201


def _create_plan(vehicle: Vehicle) -> int:
    from app.maintenance import MaintenanceRepository

    repo = MaintenanceRepository()
    try:
        return repo.insert_plan(vehicle.id, "oil", 5000, None, "2026-01-01", 85000)
    finally:
        repo.close()


# Escrituras de la flota que solo hacen el administrador y el jefe de flota. Los ids no
# existen y los cuerpos son inválidos: el rol se comprueba antes que la ruta y el cuerpo.
FLEET_WRITES = [
    ("post", "/api/vehicles", {"plate": "x"}),
    ("post", "/api/vehicles/999/odometer", {"reading_km": -1}),
    ("post", "/api/drivers", {"cedula": "x"}),
    ("patch", "/api/drivers/999", {"cedula": "x"}),
    ("post", "/api/assignments", {"driver_id": "x"}),
    ("post", "/api/assignments/999/end", {"ends_on": "x"}),
]


@pytest.mark.parametrize(("method", "path", "body"), FLEET_WRITES)
def test_a_mechanic_cannot_write_to_the_fleet(client, login, method, path, body):
    login(role="mechanic")

    response = client.request(method, path, json=body)

    assert response.status_code == 403
    assert response.json() == {"detail": "No tiene permiso para esta acción"}


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        *FLEET_WRITES,
        ("get", "/api/vehicles/abc", None),
        ("patch", "/api/vehicles/abc", {"plate": "x"}),
        ("get", "/api/drivers", None),
        ("get", "/api/drivers/abc/assignments", None),
        ("get", "/api/vehicles/1/odometer", None),
    ],
)
def test_the_session_is_checked_before_anything_else(client, method, path, body):
    response = client.request(method, path, json=body)

    assert response.status_code == 401
    assert response.json() == {"detail": "Sesión no válida o expirada"}


def test_a_mechanic_can_read_the_fleet(client, login, vehicle, db):
    from datetime import date

    from app.models import Assignment, Driver

    driver = Driver(
        first_name="Marco",
        last_name="Pesántez",
        cedula="0103456786",
        license_type="E",
        license_expires_on=date(2030, 1, 1),
        base="Guayaquil",
    )
    db.add(driver)
    db.flush()
    db.add(Assignment(driver=driver, vehicle=vehicle, starts_on=date(2026, 8, 1)))
    db.commit()
    login(role="mechanic")

    for path in (
        f"/api/vehicles/{vehicle.id}",
        f"/api/vehicles/{vehicle.id}/odometer",
        f"/api/vehicles/{vehicle.id}/assignments",
        "/api/drivers",
        f"/api/drivers/{driver.id}",
        f"/api/drivers/{driver.id}/assignments",
    ):
        assert client.get(path).status_code == 200, path
