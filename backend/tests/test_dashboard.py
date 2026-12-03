from datetime import date

import pytest

from app import maintenance
from app.models import Assignment, Driver, Vehicle


@pytest.fixture
def fleet(db):
    vehicles = [
        Vehicle(plate="ABC-1001", make="Hino", model="Dutro 300", year=2020, type="light_truck",
                base="Cuenca", odometer_km=50000, status="active"),
        Vehicle(plate="ABC-1002", make="Hino", model="Dutro 300", year=2020, type="light_truck",
                base="Cuenca", odometer_km=50000, status="active"),
        Vehicle(plate="ABC-1003", make="Hino", model="Dutro 300", year=2020, type="light_truck",
                base="Cuenca", odometer_km=50000, status="in_shop"),
        Vehicle(plate="ABC-1004", make="Hino", model="Dutro 300", year=2012, type="light_truck",
                base="Cuenca", odometer_km=50000, status="retired"),
    ]
    driver = Driver(first_name="Marco", last_name="Pesántez", cedula="0103456786",
                    license_type="C", license_expires_on=date(2030, 1, 1), base="Cuenca")
    db.add_all([*vehicles, driver])
    db.flush()
    db.add(Assignment(driver_id=driver.id, vehicle_id=vehicles[0].id, starts_on=date(2026, 8, 1)))
    db.commit()
    return vehicles


def test_counts_vehicles_by_status(client, login, fleet):
    login(role="fleet_manager")

    data = client.get("/api/dashboard").json()

    assert data["vehicles_by_status"] == {"active": 2, "in_shop": 1, "retired": 1}


def test_lists_working_vehicles_without_driver(client, login, fleet):
    login(role="fleet_manager")

    data = client.get("/api/dashboard").json()

    assert [v["plate"] for v in data["vehicles_without_driver"]] == ["ABC-1002", "ABC-1003"]


def test_mechanic_only_sees_maintenance(client, login, fleet):
    login(role="mechanic")

    data = client.get("/api/dashboard").json()

    assert set(data) == {"maintenance"}


def test_reports_the_due_soon_threshold(client, login):
    login(role="mechanic")

    data = client.get("/api/dashboard").json()

    assert data["maintenance"]["due_soon_days"] == 15
    assert data["maintenance"]["due_soon_km"] == 1000


# --- Fase 0: lo que hace hoy el backend, fijado antes del port. ---

# Mediodía en Ecuador y la misma fecha en UTC: el estado de los planes no depende de la
# zona de la máquina.
NOON = "2026-06-15T17:00:00Z"


def add_plan(vehicle, kind, interval_km, interval_months, last_done_on, last_done_km):
    repo = maintenance.MaintenanceRepository()
    try:
        return repo.insert_plan(
            vehicle.id, kind, interval_km, interval_months, last_done_on, last_done_km
        )
    finally:
        repo.close()


@pytest.fixture
def plans(fleet):
    """Planes con hoy = 2026-06-15 y los vehículos a 50000 km."""
    active, other, in_shop, retired = fleet
    return {
        # Al día por fecha (139 días) y por km (8000).
        "ok": add_plan(active, "oil", 10000, 6, "2026-05-01", 48000),
        # Justo en el umbral de 1000 km, sin fecha.
        "due_km": add_plan(active, "brakes", 20000, None, "2026-01-01", 31000),
        # Justo en el umbral de 15 días, sin km.
        "due_days": add_plan(in_shop, "clutch", None, 1, "2026-05-30", 0),
        # Vencido hace 5 días, sin km.
        "overdue_days": add_plan(other, "tires", None, 6, "2025-12-10", 0),
        # Vencido por 1000 km, sin fecha.
        "overdue_km": add_plan(active, "alignment", 10000, None, "2026-01-01", 39000),
        # Vencido por los dos: 14 días y 5000 km.
        "overdue_both": add_plan(active, "general", 20000, 12, "2025-06-01", 25000),
        # Vencido, pero de un vehículo dado de baja: no alerta.
        "retired": add_plan(retired, "oil", 5000, 1, "2025-01-01", 0),
    }


def test_an_empty_fleet_has_no_alerts(client, login):
    login(role="admin")

    data = client.get("/api/dashboard").json()

    assert data == {
        "maintenance": {
            "overdue": 0,
            "due_soon": 0,
            "items": [],
            "due_soon_days": 15,
            "due_soon_km": 1000,
        },
        "vehicles_by_status": {},
        "vehicles_without_driver": [],
    }


@pytest.mark.parametrize("role", ["admin", "fleet_manager"])
def test_managers_get_the_full_dashboard(client, login, fleet, role, frozen_at):
    frozen_at(NOON)
    login(role=role)
    add_plan(fleet[0], "oil", 10000, None, "2026-01-01", 39000)

    data = client.get("/api/dashboard").json()

    assert set(data) == {"maintenance", "vehicles_by_status", "vehicles_without_driver"}
    assert set(data["maintenance"]) == {
        "overdue", "due_soon", "items", "due_soon_days", "due_soon_km"
    }
    assert (data["maintenance"]["overdue"], data["maintenance"]["due_soon"]) == (1, 0)
    assert data["vehicles_by_status"] == {"active": 2, "in_shop": 1, "retired": 1}
    assert data["vehicles_without_driver"] == [
        {"id": fleet[1].id, "plate": "ABC-1002", "make": "Hino", "model": "Dutro 300",
         "base": "Cuenca"},
        {"id": fleet[2].id, "plate": "ABC-1003", "make": "Hino", "model": "Dutro 300",
         "base": "Cuenca"},
    ]


def test_a_mechanic_gets_the_same_maintenance_as_a_manager(client, login, plans,
                                                            frozen_at):
    frozen_at(NOON)
    login("jefe@rumbo.ec", role="fleet_manager")
    manager_view = client.get("/api/dashboard").json()
    client.cookies.clear()
    login("taller@rumbo.ec", role="mechanic")

    data = client.get("/api/dashboard").json()

    assert data == {"maintenance": manager_view["maintenance"]}


def test_alerts_are_the_plans_not_ok_by_urgency(client, login, plans, frozen_at):
    frozen_at(NOON)
    login(role="fleet_manager")

    maintenance_data = client.get("/api/dashboard").json()["maintenance"]

    assert [item["id"] for item in maintenance_data["items"]] == [
        plans["overdue_both"],
        plans["overdue_days"],
        plans["overdue_km"],
        plans["due_days"],
        plans["due_km"],
    ]
    assert [item["status"] for item in maintenance_data["items"]] == [
        "overdue", "overdue", "overdue", "due_soon", "due_soon"
    ]
    assert (maintenance_data["overdue"], maintenance_data["due_soon"]) == (3, 2)


def test_an_alert_has_the_plan_the_vehicle_and_the_status(client, login, plans, fleet,
                                                          frozen_at):
    frozen_at(NOON)
    login(role="fleet_manager")

    items = client.get("/api/dashboard").json()["maintenance"]["items"]

    first, days_only, km_only = items[0], items[1], items[2]
    # created_at sale hoy sin zona, tal como está en la base: solo se comprueba que exista.
    assert first.pop("created_at")
    assert first == {
        "id": plans["overdue_both"],
        "vehicle_id": fleet[0].id,
        "kind": "general",
        "interval_km": 20000,
        "interval_months": 12,
        "last_done_on": "2025-06-01",
        "last_done_km": 25000,
        "plate": "ABC-1001",
        "make": "Hino",
        "model": "Dutro 300",
        "odometer_km": 50000,
        "kind_label": "Revisión general",
        "next_due_on": "2026-06-01",
        "next_due_km": 45000,
        "days_left": -14,
        "km_left": -5000,
        "status": "overdue",
    }
    assert (days_only["plate"], days_only["next_due_on"], days_only["days_left"]) == (
        "ABC-1002", "2026-06-10", -5
    )
    assert (days_only["next_due_km"], days_only["km_left"]) == (None, None)
    assert (km_only["next_due_on"], km_only["days_left"]) == (None, None)
    assert (km_only["next_due_km"], km_only["km_left"]) == (49000, -1000)


def test_alerts_include_vehicles_in_the_shop_and_out_of_service(client, login, fleet, db,
                                                                frozen_at):
    frozen_at(NOON)
    login(role="fleet_manager")
    fleet[1].status = "out_of_service"
    db.commit()
    add_plan(fleet[1], "oil", 10000, None, "2026-01-01", 39000)
    add_plan(fleet[2], "oil", 10000, None, "2026-01-01", 39500)

    items = client.get("/api/dashboard").json()["maintenance"]["items"]

    assert [item["plate"] for item in items] == ["ABC-1002", "ABC-1003"]


def test_alerts_are_cut_at_15_but_counted_in_full(client, login, fleet, frozen_at):
    frozen_at(NOON)
    login(role="fleet_manager")
    # 17 planes vencidos, cada uno por un km más que el anterior, y 2 por vencer.
    for n in range(17):
        add_plan(fleet[0], "oil", 10000, None, "2026-01-01", 39000 - n)
    add_plan(fleet[0], "brakes", 10000, None, "2026-01-01", 40500)
    add_plan(fleet[0], "brakes", 10000, None, "2026-01-01", 40600)

    maintenance_data = client.get("/api/dashboard").json()["maintenance"]

    assert len(maintenance_data["items"]) == 15
    assert (maintenance_data["overdue"], maintenance_data["due_soon"]) == (17, 2)
    assert [item["km_left"] for item in maintenance_data["items"]] == [
        -1016 + n for n in range(15)
    ]


def test_an_out_of_service_vehicle_is_not_listed_without_driver(client, login, fleet, db):
    login(role="fleet_manager")
    fleet[1].status = "out_of_service"
    db.commit()

    data = client.get("/api/dashboard").json()

    assert [v["plate"] for v in data["vehicles_without_driver"]] == ["ABC-1003"]
    assert data["vehicles_by_status"] == {
        "active": 1, "in_shop": 1, "out_of_service": 1, "retired": 1
    }


def test_a_vehicle_whose_assignment_ended_has_no_driver(client, login, fleet, db):
    login(role="fleet_manager")
    assignment = db.query(Assignment).filter_by(vehicle_id=fleet[0].id).one()
    assignment.ends_on = date(2026, 8, 31)
    db.commit()

    data = client.get("/api/dashboard").json()

    assert [v["plate"] for v in data["vehicles_without_driver"]] == [
        "ABC-1001", "ABC-1002", "ABC-1003"
    ]


def test_the_dashboard_requires_a_session(client):
    response = client.get("/api/dashboard")

    assert response.status_code == 401
    assert response.json() == {"detail": "Sesión no válida o expirada"}


# 02:30 UTC del 1 de marzo son las 21:30 del 28 de febrero en Ecuador.
EVENING_IN_ECUADOR = "2026-03-01T02:30:00Z"


@pytest.mark.xfail(
    strict=True, reason="plan §8.6: los días que faltan cuentan desde la fecha de Ecuador"
)
def test_days_left_count_from_ecuadors_date(client, login, fleet, frozen_at):
    frozen_at(EVENING_IN_ECUADOR)
    login(role="fleet_manager")
    # Vence el 1 de marzo: mañana en Ecuador.
    add_plan(fleet[0], "oil", None, 1, "2026-02-01", 0)

    [item] = client.get("/api/dashboard").json()["maintenance"]["items"]

    assert (item["next_due_on"], item["days_left"], item["status"]) == (
        "2026-03-01", 1, "due_soon"
    )


@pytest.mark.xfail(
    strict=True, reason="plan §8.6: un plan que vence hoy en Ecuador está por vencer, no vencido"
)
def test_a_plan_due_today_in_ecuador_is_due_soon(client, login, fleet, frozen_at):
    frozen_at(EVENING_IN_ECUADOR)
    login(role="fleet_manager")
    # Vence el 28 de febrero: hoy en Ecuador.
    add_plan(fleet[0], "oil", None, 1, "2026-01-28", 0)

    maintenance_data = client.get("/api/dashboard").json()["maintenance"]

    assert (maintenance_data["overdue"], maintenance_data["due_soon"]) == (0, 1)
    [item] = maintenance_data["items"]
    assert (item["next_due_on"], item["days_left"], item["status"]) == (
        "2026-02-28", 0, "due_soon"
    )
