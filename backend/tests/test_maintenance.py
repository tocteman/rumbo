import datetime

import pytest

from app.maintenance import (
    STATUS_DUE_SOON,
    STATUS_OK,
    STATUS_OVERDUE,
    MaintenanceRepository,
    add_months,
    compute_status,
    urgency,
)
from app.models import MaintenanceRecord, OdometerReading, Vehicle, WorkOrder

# Mediodía en Ecuador (17:00 UTC): la fecha de la máquina y la de Ecuador coinciden,
# así los tests de caracterización no dependen de la hora a la que se corren.
NOON = "2026-06-15T17:00:00Z"
TODAY = "2026-06-15"

# 21:30 del 28 de febrero en Ecuador, que en UTC ya es 1 de marzo (plan §8.6).
NIGHT = "2026-03-01T02:30:00Z"

PLAN_KEYS = {
    "id",
    "vehicle_id",
    "kind",
    "interval_km",
    "interval_months",
    "last_done_on",
    "last_done_km",
    "created_at",
    "kind_label",
}
STATUS_KEYS = {"next_due_on", "next_due_km", "days_left", "km_left", "status"}
FLEET_KEYS = PLAN_KEYS | STATUS_KEYS | {"plate", "make", "model", "odometer_km"}
RECORD_KEYS = {
    "id",
    "plan_id",
    "vehicle_id",
    "kind",
    "performed_on",
    "odometer_km",
    "shop",
    "cost_usd",
    "notes",
    "created_at",
    "kind_label",
}


@pytest.fixture
def make_vehicle(db):
    def _make_vehicle(
        plate="ABC-1234", type="light_truck", odometer_km=80000, status="active"
    ) -> Vehicle:
        vehicle = Vehicle(
            plate=plate,
            make="Hino",
            model="Dutro 300",
            year=2020,
            type=type,
            base="Cuenca",
            odometer_km=odometer_km,
            status=status,
        )
        db.add(vehicle)
        db.commit()
        return vehicle

    return _make_vehicle


@pytest.fixture
def vehicle(make_vehicle) -> Vehicle:
    return make_vehicle()


def insert_plan(
    vehicle_id,
    kind="oil",
    interval_km=5000,
    interval_months=None,
    last_done_on="2026-01-10",
    last_done_km=80000,
) -> int:
    repo = MaintenanceRepository()
    try:
        return repo.insert_plan(
            vehicle_id, kind, interval_km, interval_months, last_done_on, last_done_km
        )
    finally:
        repo.close()


def get_plan(plan_id) -> dict:
    repo = MaintenanceRepository()
    try:
        return dict(repo.get_plan(plan_id))
    finally:
        repo.close()


def record_body(plan_id, **changes) -> dict:
    body = {
        "plan_id": plan_id,
        "performed_on": "2026-06-01",
        "odometer_km": "81000",
        "shop": "Taller Andrade",
        "cost_usd": "85",
        "notes": "Sin novedad",
    }
    body.update(changes)
    return body


# --- GET /kinds ---


def test_kinds_are_listed_in_order(client, login):
    login()

    response = client.get("/api/maintenance/kinds")

    assert response.status_code == 200
    assert response.json() == [
        {"value": "oil", "label": "Cambio de aceite y filtros"},
        {"value": "brakes", "label": "Frenos"},
        {"value": "clutch", "label": "Embrague"},
        {"value": "tires", "label": "Llantas"},
        {"value": "alignment", "label": "Alineación y balanceo"},
        {"value": "general", "label": "Revisión general"},
    ]


# --- compute_status ---


def test_plan_far_from_due_is_ok():
    plan = {
        "interval_months": 6,
        "interval_km": 10000,
        "last_done_on": "2026-01-10",
        "last_done_km": 100000,
    }

    result = compute_status(plan, 102000, today=datetime.date(2026, 2, 18))

    assert result["status"] == STATUS_OK
    assert result["next_due_on"] == "2026-07-10"
    assert result["next_due_km"] == 110000


def months_plan(months=1, last_done_on="2026-01-10") -> dict:
    return {
        "interval_months": months,
        "interval_km": None,
        "last_done_on": last_done_on,
        "last_done_km": 0,
    }


def km_plan(km=5000, last_done_km=100000) -> dict:
    return {
        "interval_months": None,
        "interval_km": km,
        "last_done_on": "2026-01-10",
        "last_done_km": last_done_km,
    }


def test_plan_past_its_date_is_overdue():
    result = compute_status(months_plan(), 0, today=datetime.date(2026, 2, 11))

    assert result["next_due_on"] == "2026-02-10"
    assert result["days_left"] == -1
    assert result["status"] == STATUS_OVERDUE


def test_plan_past_its_km_is_overdue():
    result = compute_status(km_plan(), 105001, today=datetime.date(2026, 2, 1))

    assert result["next_due_km"] == 105000
    assert result["km_left"] == -1
    assert result["status"] == STATUS_OVERDUE


@pytest.mark.parametrize(
    ("today", "days_left", "status"),
    [
        (datetime.date(2026, 1, 26), 15, STATUS_DUE_SOON),
        (datetime.date(2026, 1, 25), 16, STATUS_OK),
        (datetime.date(2026, 2, 10), 0, STATUS_DUE_SOON),
    ],
)
def test_due_soon_threshold_by_days(today, days_left, status):
    result = compute_status(months_plan(), 0, today=today)

    assert result["days_left"] == days_left
    assert result["status"] == status


@pytest.mark.parametrize(
    ("current_km", "km_left", "status"),
    [
        (104000, 1000, STATUS_DUE_SOON),
        (103999, 1001, STATUS_OK),
        (105000, 0, STATUS_DUE_SOON),
    ],
)
def test_due_soon_threshold_by_km(current_km, km_left, status):
    result = compute_status(km_plan(), current_km, today=datetime.date(2026, 1, 11))

    assert result["km_left"] == km_left
    assert result["status"] == status


def test_km_only_plan_has_no_date_fields():
    result = compute_status(km_plan(), 100000, today=datetime.date(2026, 1, 11))

    assert result == {
        "next_due_on": None,
        "next_due_km": 105000,
        "days_left": None,
        "km_left": 5000,
        "status": STATUS_OK,
    }


def test_months_only_plan_has_no_km_fields():
    result = compute_status(months_plan(6), 999999, today=datetime.date(2026, 1, 11))

    assert result == {
        "next_due_on": "2026-07-10",
        "next_due_km": None,
        "days_left": 180,
        "km_left": None,
        "status": STATUS_OK,
    }


@pytest.mark.parametrize(
    ("current_km", "today"),
    [
        # Vencido por km, al día por fecha.
        (106000, datetime.date(2026, 1, 11)),
        # Vencido por fecha, al día por km.
        (100000, datetime.date(2026, 8, 1)),
    ],
)
def test_plan_is_overdue_when_either_limit_is_passed(current_km, today):
    plan = {
        "interval_months": 6,
        "interval_km": 5000,
        "last_done_on": "2026-01-10",
        "last_done_km": 100000,
    }

    assert compute_status(plan, current_km, today=today)["status"] == STATUS_OVERDUE


# --- add_months ---


@pytest.mark.parametrize(
    ("start", "months", "expected"),
    [
        (datetime.date(2026, 1, 31), 1, datetime.date(2026, 2, 28)),
        (datetime.date(2028, 1, 31), 1, datetime.date(2028, 2, 29)),
        (datetime.date(2028, 2, 29), 12, datetime.date(2029, 2, 28)),
        (datetime.date(2026, 11, 15), 3, datetime.date(2027, 2, 15)),
        (datetime.date(2026, 12, 31), 1, datetime.date(2027, 1, 31)),
    ],
)
def test_add_months_clips_to_the_end_of_the_month(start, months, expected):
    assert add_months(start, months) == expected


# --- urgency ---


def test_urgency_orders_by_status_then_days_then_km():
    plans = [
        {"name": "ok_km", "status": STATUS_OK, "days_left": None, "km_left": 3000},
        {"name": "ok_days", "status": STATUS_OK, "days_left": 100, "km_left": None},
        {"name": "soon_km", "status": STATUS_DUE_SOON, "days_left": None, "km_left": 500},
        {"name": "soon_days", "status": STATUS_DUE_SOON, "days_left": 10, "km_left": None},
        {"name": "late_km", "status": STATUS_OVERDUE, "days_left": None, "km_left": -10},
        {"name": "late_days", "status": STATUS_OVERDUE, "days_left": -3, "km_left": None},
        {"name": "late_both", "status": STATUS_OVERDUE, "days_left": -3, "km_left": -50},
    ]

    ordered = [p["name"] for p in sorted(plans, key=urgency)]

    assert ordered == [
        "late_both",
        "late_days",
        "late_km",
        "soon_days",
        "soon_km",
        "ok_days",
        "ok_km",
    ]


# --- GET /vehicles/{id}/plans ---


def test_vehicle_plans_include_status_and_are_ordered_by_id(client, login, vehicle, frozen_at):
    frozen_at(NOON)
    login()
    brakes_id = insert_plan(
        vehicle.id, kind="brakes", interval_km=None, interval_months=6, last_done_on="2026-01-01"
    )
    oil_id = insert_plan(vehicle.id, kind="oil", interval_km=5000, last_done_km=79500)

    response = client.get(f"/api/maintenance/vehicles/{vehicle.id}/plans")

    assert response.status_code == 200
    plans = response.json()
    assert [p["id"] for p in plans] == [brakes_id, oil_id]
    assert all(set(p) == PLAN_KEYS | STATUS_KEYS for p in plans)
    brakes, oil = plans
    assert brakes["vehicle_id"] == vehicle.id
    assert brakes["kind"] == "brakes"
    assert brakes["kind_label"] == "Frenos"
    assert brakes["interval_km"] is None
    assert brakes["interval_months"] == 6
    assert brakes["last_done_on"] == "2026-01-01"
    assert brakes["last_done_km"] == 80000
    assert brakes["next_due_on"] == "2026-07-01"
    assert brakes["days_left"] == 16
    assert brakes["next_due_km"] is None
    assert brakes["km_left"] is None
    assert brakes["status"] == "ok"
    assert isinstance(brakes["created_at"], str) and brakes["created_at"]
    assert oil["next_due_on"] is None
    assert oil["days_left"] is None
    assert oil["next_due_km"] == 84500
    assert oil["km_left"] == 4500


def test_vehicle_plans_include_retired_vehicles(client, login, make_vehicle):
    login()
    retired = make_vehicle(status="retired")
    plan_id = insert_plan(retired.id)

    response = client.get(f"/api/maintenance/vehicles/{retired.id}/plans")

    assert response.status_code == 200
    assert [p["id"] for p in response.json()] == [plan_id]


def test_vehicle_plans_of_unknown_vehicle(client, login):
    login()

    response = client.get("/api/maintenance/vehicles/999/plans")

    assert response.status_code == 404
    assert response.json() == {"detail": "Vehículo no encontrado"}


def test_vehicle_id_must_be_an_integer(client, login):
    login()

    response = client.get("/api/maintenance/vehicles/abc/plans")

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == ["path", "vehicle_id"]


# --- GET /plans ---


def test_fleet_plans_page_shape(client, login, vehicle, frozen_at):
    frozen_at(NOON)
    login()
    plan_id = insert_plan(vehicle.id)

    response = client.get("/api/maintenance/plans")

    assert response.status_code == 200
    body = response.json()
    assert set(body) == {"items", "total", "page", "page_size"}
    assert body["total"] == 1
    assert body["page"] == 1
    assert body["page_size"] == 10
    (item,) = body["items"]
    assert set(item) == FLEET_KEYS
    assert item["id"] == plan_id
    assert item["vehicle_id"] == vehicle.id
    assert item["plate"] == "ABC-1234"
    assert item["make"] == "Hino"
    assert item["model"] == "Dutro 300"
    assert item["odometer_km"] == 80000
    assert item["kind_label"] == "Cambio de aceite y filtros"
    assert item["next_due_km"] == 85000
    assert item["km_left"] == 5000
    assert item["status"] == "ok"


def test_fleet_plans_are_ordered_by_urgency(client, login, vehicle, frozen_at):
    frozen_at(NOON)
    login()
    ok_km = insert_plan(vehicle.id, kind="oil", interval_km=10000, last_done_km=80000)
    ok_months = insert_plan(
        vehicle.id, kind="general", interval_km=None, interval_months=12, last_done_on="2026-01-01"
    )
    soon = insert_plan(vehicle.id, kind="tires", interval_km=1000, last_done_km=79500)
    late_km = insert_plan(vehicle.id, kind="clutch", interval_km=5000, last_done_km=70000)
    late_date = insert_plan(
        vehicle.id, kind="brakes", interval_km=None, interval_months=1, last_done_on="2026-04-01"
    )

    items = client.get("/api/maintenance/plans").json()["items"]

    assert [p["id"] for p in items] == [late_date, late_km, soon, ok_months, ok_km]
    assert [p["status"] for p in items] == ["overdue", "overdue", "due_soon", "ok", "ok"]


@pytest.mark.parametrize("q", ["abc", "ABC-1234", "c-12", "234"])
def test_fleet_plans_search_plate_partially_ignoring_case(client, login, make_vehicle, q):
    login()
    wanted = make_vehicle(plate="ABC-1234")
    other = make_vehicle(plate="XYZ-9876")
    plan_id = insert_plan(wanted.id)
    insert_plan(other.id)

    body = client.get("/api/maintenance/plans", params={"q": q}).json()

    assert [p["id"] for p in body["items"]] == [plan_id]
    assert body["total"] == 1


def test_fleet_plans_filter_by_status(client, login, vehicle, frozen_at):
    frozen_at(NOON)
    login()
    late = insert_plan(vehicle.id, kind="oil", interval_km=5000, last_done_km=70000)
    insert_plan(vehicle.id, kind="tires", interval_km=10000, last_done_km=80000)

    body = client.get("/api/maintenance/plans", params={"status": "overdue"}).json()

    assert [p["id"] for p in body["items"]] == [late]
    assert body["total"] == 1


def test_fleet_plans_unknown_status_gives_an_empty_page(client, login, vehicle):
    login()
    insert_plan(vehicle.id)

    response = client.get("/api/maintenance/plans", params={"status": "whatever"})

    assert response.status_code == 200
    assert response.json() == {"items": [], "total": 0, "page": 1, "page_size": 10}


def test_fleet_plans_paginate_after_filtering(client, login, vehicle, frozen_at):
    frozen_at(NOON)
    login()
    # Tres vencidos por km, de más a menos urgente, y dos al día.
    late = [
        insert_plan(vehicle.id, kind="oil", interval_km=1000, last_done_km=70000),
        insert_plan(vehicle.id, kind="brakes", interval_km=2000, last_done_km=70000),
        insert_plan(vehicle.id, kind="clutch", interval_km=3000, last_done_km=70000),
    ]
    insert_plan(vehicle.id, kind="tires", interval_km=10000, last_done_km=80000)
    insert_plan(vehicle.id, kind="general", interval_km=20000, last_done_km=80000)

    first = client.get(
        "/api/maintenance/plans", params={"status": "overdue", "page_size": 2}
    ).json()
    second = client.get(
        "/api/maintenance/plans", params={"status": "overdue", "page_size": 2, "page": 2}
    ).json()

    assert [p["id"] for p in first["items"]] == late[:2]
    assert [p["id"] for p in second["items"]] == late[2:]
    assert first["total"] == second["total"] == 3
    assert second["page"] == 2
    assert second["page_size"] == 2


def test_fleet_plans_page_out_of_range(client, login, vehicle):
    login()
    insert_plan(vehicle.id)
    insert_plan(vehicle.id, kind="tires")

    body = client.get("/api/maintenance/plans", params={"page": 5}).json()

    assert body == {"items": [], "total": 2, "page": 5, "page_size": 10}


def test_fleet_plans_exclude_retired_vehicles(client, login, make_vehicle):
    login()
    active = make_vehicle(plate="ABC-1234")
    retired = make_vehicle(plate="XYZ-9876", status="retired")
    plan_id = insert_plan(active.id)
    insert_plan(retired.id)

    body = client.get("/api/maintenance/plans").json()

    assert [p["id"] for p in body["items"]] == [plan_id]
    assert body["total"] == 1


@pytest.mark.parametrize(
    ("params", "field"),
    [
        ({"page": 0}, "page"),
        ({"page": "abc"}, "page"),
        ({"page_size": 0}, "page_size"),
        ({"page_size": 101}, "page_size"),
    ],
)
def test_fleet_plans_validate_pagination(client, login, params, field):
    login()

    response = client.get("/api/maintenance/plans", params=params)

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == ["query", field]


@pytest.mark.xfail(strict=True, reason="plan §8.1: la búsqueda q se pega dentro del SQL")
def test_fleet_search_cannot_inject_sql(client, login, make_vehicle):
    login()
    insert_plan(make_vehicle(plate="ABC-1234").id)
    insert_plan(make_vehicle(plate="XYZ-9876").id)

    response = client.get("/api/maintenance/plans", params={"q": "' OR 1=1 --"})

    assert response.status_code == 200
    assert response.json()["items"] == []


@pytest.mark.xfail(strict=True, reason="plan §8.1: una comilla en q rompe el SQL")
def test_fleet_search_accepts_a_quote(client, login, vehicle):
    login()
    insert_plan(vehicle.id)

    response = client.get("/api/maintenance/plans", params={"q": "a'b"})

    assert response.status_code == 200
    assert response.json()["items"] == []


# --- POST /vehicles/{id}/plans ---


def test_create_plan(client, login, vehicle):
    login(role="fleet_manager")

    response = client.post(
        f"/api/maintenance/vehicles/{vehicle.id}/plans",
        json={
            "kind": "oil",
            "interval_km": 5000,
            "interval_months": 6,
            "last_done_on": "2026-05-01",
            "last_done_km": 78000,
        },
    )

    assert response.status_code == 201
    plan = response.json()
    assert set(plan) == PLAN_KEYS
    assert plan["vehicle_id"] == vehicle.id
    assert plan["kind"] == "oil"
    assert plan["kind_label"] == "Cambio de aceite y filtros"
    assert plan["interval_km"] == 5000
    assert plan["interval_months"] == 6
    assert plan["last_done_on"] == "2026-05-01"
    assert plan["last_done_km"] == 78000
    assert isinstance(plan["created_at"], str) and plan["created_at"]
    assert get_plan(plan["id"])["kind"] == "oil"


def test_create_plan_defaults_to_today_and_the_vehicle_km(client, login, vehicle, frozen_at):
    frozen_at(NOON)
    login(role="fleet_manager")

    response = client.post(
        f"/api/maintenance/vehicles/{vehicle.id}/plans",
        json={
            "kind": "brakes",
            "interval_km": "",
            "interval_months": "6",
            "last_done_on": "",
            "last_done_km": "",
        },
    )

    assert response.status_code == 201
    plan = response.json()
    assert plan["interval_km"] is None
    assert plan["interval_months"] == 6
    assert plan["last_done_on"] == TODAY
    assert plan["last_done_km"] == 80000


def test_create_plan_without_optional_fields(client, login, vehicle, frozen_at):
    frozen_at(NOON)
    login(role="fleet_manager")

    response = client.post(
        f"/api/maintenance/vehicles/{vehicle.id}/plans", json={"kind": "oil", "interval_km": 5000}
    )

    assert response.status_code == 201
    plan = response.json()
    assert plan["interval_months"] is None
    assert plan["last_done_on"] == TODAY
    assert plan["last_done_km"] == 80000


def test_create_plan_reads_numbers_written_as_text(client, login, vehicle):
    login(role="fleet_manager")

    response = client.post(
        f"/api/maintenance/vehicles/{vehicle.id}/plans",
        json={
            "kind": "oil",
            "interval_km": "5000",
            "interval_months": " 3 ",
            "last_done_on": "2026-2-3",
            "last_done_km": "77000",
        },
    )

    assert response.status_code == 201
    plan = response.json()
    assert plan["interval_km"] == 5000
    assert plan["interval_months"] == 3
    assert plan["last_done_on"] == "2026-02-03"
    assert plan["last_done_km"] == 77000


def test_create_plan_allows_repeated_kinds_and_negative_km(client, login, vehicle):
    login(role="fleet_manager")
    url = f"/api/maintenance/vehicles/{vehicle.id}/plans"

    first = client.post(url, json={"kind": "oil", "interval_km": 5000})
    second = client.post(url, json={"kind": "oil", "interval_km": 5000, "last_done_km": -5})

    assert first.status_code == second.status_code == 201
    assert second.json()["last_done_km"] == -5
    assert [p["kind"] for p in client.get(url).json()] == ["oil", "oil"]


@pytest.mark.parametrize(
    ("body", "message"),
    [
        ({"interval_km": 5000}, "Tipo de mantenimiento inválido"),
        ({"kind": "wash", "interval_km": 5000}, "Tipo de mantenimiento inválido"),
        # El tipo se mira antes que los intervalos.
        ({"kind": "wash", "interval_km": "abc"}, "Tipo de mantenimiento inválido"),
        ({"kind": "oil", "interval_km": "abc"}, "El intervalo en km debe ser un número"),
        ({"kind": "oil", "interval_km": "5.5"}, "El intervalo en km debe ser un número"),
        # El km se mira antes que los meses.
        (
            {"kind": "oil", "interval_km": "abc", "interval_months": "abc"},
            "El intervalo en km debe ser un número",
        ),
        ({"kind": "oil", "interval_km": 0}, "El intervalo en km debe ser mayor que cero"),
        ({"kind": "oil", "interval_km": "-5"}, "El intervalo en km debe ser mayor que cero"),
        ({"kind": "oil", "interval_months": "abc"}, "El intervalo en meses debe ser un número"),
        ({"kind": "oil", "interval_months": 0}, "El intervalo en meses debe ser mayor que cero"),
        (
            {"kind": "oil", "interval_km": 5000, "interval_months": -1},
            "El intervalo en meses debe ser mayor que cero",
        ),
        ({"kind": "oil"}, "El plan necesita un intervalo en km, en meses o ambos"),
        (
            {"kind": "oil", "interval_km": "", "interval_months": None},
            "El plan necesita un intervalo en km, en meses o ambos",
        ),
        # Los intervalos se miran antes que la fecha.
        (
            {"kind": "oil", "last_done_on": "2026-13-01"},
            "El plan necesita un intervalo en km, en meses o ambos",
        ),
        (
            {"kind": "oil", "interval_km": 5000, "last_done_on": "2026-13-01"},
            "Fecha inválida: 2026-13-01",
        ),
        (
            {"kind": "oil", "interval_km": 5000, "last_done_on": "2026-02-30"},
            "Fecha inválida: 2026-02-30",
        ),
        (
            {"kind": "oil", "interval_km": 5000, "last_done_on": "01/02/2026"},
            "Fecha inválida: 01/02/2026",
        ),
        # La fecha se mira antes que el kilometraje.
        (
            {"kind": "oil", "interval_km": 5000, "last_done_on": "x", "last_done_km": "abc"},
            "Fecha inválida: x",
        ),
        (
            {"kind": "oil", "interval_km": 5000, "last_done_km": "abc"},
            "El kilometraje debe ser un número",
        ),
        (
            {"kind": "oil", "interval_km": 5000, "last_done_km": "1.5"},
            "El kilometraje debe ser un número",
        ),
    ],
)
def test_create_plan_messages(client, login, vehicle, body, message):
    login(role="fleet_manager")

    response = client.post(f"/api/maintenance/vehicles/{vehicle.id}/plans", json=body)

    assert response.status_code == 422
    assert response.json() == {"detail": message}


def test_create_plan_for_unknown_vehicle(client, login):
    login(role="fleet_manager")

    # El vehículo se busca antes de validar el cuerpo.
    response = client.post("/api/maintenance/vehicles/999/plans", json={"kind": "wash"})

    assert response.status_code == 404
    assert response.json() == {"detail": "Vehículo no encontrado"}


@pytest.mark.parametrize("value", [5.7, True])
@pytest.mark.xfail(strict=True, reason="plan §8.10: los intervalos aceptan 5.7 y true")
def test_intervals_must_be_whole_numbers(client, login, vehicle, value):
    login(role="fleet_manager")

    response = client.post(
        f"/api/maintenance/vehicles/{vehicle.id}/plans", json={"kind": "oil", "interval_km": value}
    )

    assert response.status_code == 422
    assert response.json() == {"detail": "El intervalo en km debe ser un número"}


@pytest.mark.xfail(strict=True, reason="plan §8.10: un kind que es una lista da 500")
def test_kind_must_be_text(client, login, vehicle):
    login(role="fleet_manager")

    response = client.post(
        f"/api/maintenance/vehicles/{vehicle.id}/plans",
        json={"kind": ["oil"], "interval_km": 5000},
    )

    assert response.status_code == 422
    assert response.json() == {"detail": "Tipo de mantenimiento inválido"}


# --- POST /vehicles/{id}/plans/defaults ---

EXPECTED_DEFAULTS = {
    "heavy_truck": [
        ("oil", 10000, 4),
        ("brakes", 20000, 6),
        ("clutch", 60000, None),
        ("tires", 60000, None),
        ("alignment", 15000, 6),
        ("general", 30000, 12),
    ],
    "light_truck": [
        ("oil", 7000, 4),
        ("brakes", 20000, 6),
        ("clutch", 50000, None),
        ("tires", 50000, None),
        ("alignment", 10000, 6),
        ("general", 20000, 12),
    ],
    "van": [
        ("oil", 8000, 6),
        ("brakes", 25000, 12),
        ("tires", 45000, None),
        ("alignment", 10000, 6),
        ("general", 20000, 12),
    ],
    "pickup": [
        ("oil", 5000, 6),
        ("brakes", 25000, 12),
        ("tires", 45000, None),
        ("alignment", 10000, 6),
        ("general", 20000, 12),
    ],
}


@pytest.mark.parametrize("vehicle_type", list(EXPECTED_DEFAULTS))
def test_default_plans_by_vehicle_type(client, login, make_vehicle, frozen_at, vehicle_type):
    frozen_at(NOON)
    login(role="fleet_manager")
    vehicle = make_vehicle(type=vehicle_type, odometer_km=123456)

    response = client.post(f"/api/maintenance/vehicles/{vehicle.id}/plans/defaults")

    assert response.status_code == 201
    plans = response.json()
    created = [(p["kind"], p["interval_km"], p["interval_months"]) for p in plans]
    assert created == EXPECTED_DEFAULTS[vehicle_type]
    assert [p["id"] for p in plans] == sorted(p["id"] for p in plans)
    assert all(set(p) == PLAN_KEYS for p in plans)
    assert {p["last_done_on"] for p in plans} == {TODAY}
    assert {p["last_done_km"] for p in plans} == {123456}


def test_default_plans_do_not_duplicate_kinds(client, login, vehicle):
    login(role="fleet_manager")
    oil = insert_plan(vehicle.id, kind="oil", interval_km=1234, last_done_km=1)
    url = f"/api/maintenance/vehicles/{vehicle.id}/plans/defaults"

    first = client.post(url)
    second = client.post(url)

    assert first.status_code == second.status_code == 201
    assert first.json() == second.json()
    plans = second.json()
    kinds = [p["kind"] for p in plans]
    assert kinds == ["oil", "brakes", "clutch", "tires", "alignment", "general"]
    assert plans[0]["id"] == oil
    assert plans[0]["interval_km"] == 1234


def test_default_plans_for_an_unknown_type_create_nothing(client, login, make_vehicle):
    login(role="fleet_manager")
    vehicle = make_vehicle(type="bus")

    response = client.post(f"/api/maintenance/vehicles/{vehicle.id}/plans/defaults")

    assert response.status_code == 201
    assert response.json() == []


def test_default_plans_work_for_retired_vehicles(client, login, make_vehicle):
    login(role="fleet_manager")
    vehicle = make_vehicle(type="pickup", status="retired")

    response = client.post(f"/api/maintenance/vehicles/{vehicle.id}/plans/defaults")

    assert response.status_code == 201
    assert len(response.json()) == 5


def test_default_plans_for_unknown_vehicle(client, login):
    login(role="fleet_manager")

    response = client.post("/api/maintenance/vehicles/999/plans/defaults")

    assert response.status_code == 404
    assert response.json() == {"detail": "Vehículo no encontrado"}


# --- PUT /plans/{id} ---


def test_update_plan(client, login, vehicle):
    login(role="admin")
    plan_id = insert_plan(vehicle.id)

    response = client.put(
        f"/api/maintenance/plans/{plan_id}",
        json={
            "kind": "brakes",
            "interval_km": "20000",
            "interval_months": 6,
            "last_done_on": "2026-03-04",
            "last_done_km": 75000,
        },
    )

    assert response.status_code == 200
    plan = response.json()
    assert set(plan) == PLAN_KEYS
    assert plan["id"] == plan_id
    assert plan["vehicle_id"] == vehicle.id
    assert plan["kind"] == "brakes"
    assert plan["kind_label"] == "Frenos"
    assert plan["interval_km"] == 20000
    assert plan["interval_months"] == 6
    assert plan["last_done_on"] == "2026-03-04"
    assert plan["last_done_km"] == 75000
    assert get_plan(plan_id)["kind"] == "brakes"


def test_update_plan_validates_like_create(client, login, vehicle):
    login(role="admin")
    plan_id = insert_plan(vehicle.id)

    response = client.put(
        f"/api/maintenance/plans/{plan_id}",
        json={
            "kind": "wash",
            "interval_km": 5000,
            "interval_months": None,
            "last_done_on": "2026-03-04",
            "last_done_km": 75000,
        },
    )

    assert response.status_code == 422
    assert response.json() == {"detail": "Tipo de mantenimiento inválido"}
    assert get_plan(plan_id)["kind"] == "oil"


def test_update_unknown_plan(client, login):
    login(role="admin")

    response = client.put("/api/maintenance/plans/999", json={"kind": "wash"})

    assert response.status_code == 404
    assert response.json() == {"detail": "Plan no encontrado"}


@pytest.mark.xfail(strict=True, reason="plan §8.20: el PUT pone valores por omisión sin avisar")
def test_update_plan_requires_every_field(client, login, vehicle):
    login(role="admin")
    plan_id = insert_plan(vehicle.id, last_done_km=70000)
    before = get_plan(plan_id)

    response = client.put(
        f"/api/maintenance/plans/{plan_id}", json={"kind": "oil", "interval_months": 3}
    )

    assert response.status_code == 422
    assert response.json() == {"detail": "Falta el campo interval_km"}
    assert get_plan(plan_id) == before


# --- DELETE /plans/{id} ---


def test_delete_plan_unlinks_records_and_work_orders(client, login, vehicle, db):
    login(role="fleet_manager")
    plan_id = insert_plan(vehicle.id)
    assert client.post("/api/maintenance/records", json=record_body(plan_id)).status_code == 201
    db.add(WorkOrder(number=1, vehicle_id=vehicle.id, plan_id=plan_id, description="Aceite"))
    db.commit()

    response = client.delete(f"/api/maintenance/plans/{plan_id}")

    assert response.status_code == 204
    assert response.content == b""
    db.expire_all()
    assert db.query(WorkOrder).one().plan_id is None
    assert db.query(MaintenanceRecord).one().plan_id is None
    assert client.get(f"/api/maintenance/vehicles/{vehicle.id}/plans").json() == []
    records = client.get(f"/api/maintenance/vehicles/{vehicle.id}/records").json()
    assert records[0]["plan_id"] is None


def test_delete_unknown_plan(client, login):
    login(role="fleet_manager")

    response = client.delete("/api/maintenance/plans/999")

    assert response.status_code == 404
    assert response.json() == {"detail": "Plan no encontrado"}


# --- Permisos ---


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("post", "/api/maintenance/vehicles/{vehicle}/plans", {"kind": "oil", "interval_km": 1}),
        ("post", "/api/maintenance/vehicles/{vehicle}/plans/defaults", None),
        ("put", "/api/maintenance/plans/{plan}", {"kind": "oil", "interval_km": 1}),
        ("delete", "/api/maintenance/plans/{plan}", None),
    ],
)
def test_mechanic_cannot_change_plans(client, login, vehicle, method, path, body):
    login(role="mechanic")
    plan_id = insert_plan(vehicle.id)
    before = get_plan(plan_id)
    url = path.format(vehicle=vehicle.id, plan=plan_id)

    if body is None:
        response = client.request(method, url)
    else:
        response = client.request(method, url, json=body)

    assert response.status_code == 403
    assert response.json() == {"detail": "No tiene permiso para esta acción"}
    plans = client.get(f"/api/maintenance/vehicles/{vehicle.id}/plans").json()
    assert [p["id"] for p in plans] == [plan_id]
    assert get_plan(plan_id) == before


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("get", "/api/maintenance/kinds"),
        ("get", "/api/maintenance/vehicles/1/plans"),
        ("get", "/api/maintenance/plans"),
        ("post", "/api/maintenance/vehicles/1/plans"),
        ("post", "/api/maintenance/vehicles/1/plans/defaults"),
        ("put", "/api/maintenance/plans/1"),
        ("delete", "/api/maintenance/plans/1"),
        ("get", "/api/maintenance/vehicles/1/records"),
        ("post", "/api/maintenance/records"),
    ],
)
def test_every_route_needs_a_session(client, method, path):
    if method in ("post", "put"):
        response = client.request(method, path, json={})
    else:
        response = client.request(method, path)

    assert response.status_code == 401
    assert response.json() == {"detail": "Sesión no válida o expirada"}


# --- GET /vehicles/{id}/records ---


def test_records_are_listed_newest_first(client, login, vehicle):
    login()
    plan_id = insert_plan(vehicle.id, last_done_on="2026-01-01")
    ids = []
    for performed_on in ["2026-03-01", "2026-05-01", "2026-03-01"]:
        response = client.post(
            "/api/maintenance/records", json=record_body(plan_id, performed_on=performed_on)
        )
        assert response.status_code == 201
        ids.append(response.json()["id"])
    first, second, third = ids

    response = client.get(f"/api/maintenance/vehicles/{vehicle.id}/records")

    assert response.status_code == 200
    records = response.json()
    assert [(r["id"], r["performed_on"]) for r in records] == [
        (second, "2026-05-01"),
        (third, "2026-03-01"),
        (first, "2026-03-01"),
    ]
    assert all(set(r) == RECORD_KEYS for r in records)


def test_records_of_unknown_vehicle(client, login):
    login()

    response = client.get("/api/maintenance/vehicles/999/records")

    assert response.status_code == 404
    assert response.json() == {"detail": "Vehículo no encontrado"}


# --- POST /records ---


def test_create_record(client, login, vehicle):
    login()
    plan_id = insert_plan(vehicle.id, kind="brakes")

    response = client.post(
        "/api/maintenance/records",
        json=record_body(plan_id, shop="  Taller Andrade  ", notes="  Pastillas nuevas  "),
    )

    assert response.status_code == 201
    record = response.json()
    assert set(record) == RECORD_KEYS
    assert record["plan_id"] == plan_id
    assert record["vehicle_id"] == vehicle.id
    assert record["kind"] == "brakes"
    assert record["kind_label"] == "Frenos"
    assert record["performed_on"] == "2026-06-01"
    assert record["odometer_km"] == 81000
    assert record["shop"] == "Taller Andrade"
    assert record["notes"] == "Pastillas nuevas"
    assert record["cost_usd"] == "85.00"
    assert isinstance(record["created_at"], str) and record["created_at"]
    listed = client.get(f"/api/maintenance/vehicles/{vehicle.id}/records").json()
    assert listed == [record]


@pytest.mark.parametrize(
    ("cost", "expected"),
    [(85, "85.00"), ("85", "85.00"), ("10.5", "10.50"), (10.5, "10.50"), ("0", "0.00")],
)
def test_record_cost_has_two_decimals(client, login, vehicle, cost, expected):
    login()
    plan_id = insert_plan(vehicle.id)

    response = client.post("/api/maintenance/records", json=record_body(plan_id, cost_usd=cost))

    assert response.status_code == 201
    assert response.json()["cost_usd"] == expected
    listed = client.get(f"/api/maintenance/vehicles/{vehicle.id}/records").json()
    assert listed[0]["cost_usd"] == expected


@pytest.mark.parametrize("notes", [None, ""])
def test_record_without_notes(client, login, vehicle, notes):
    login()
    plan_id = insert_plan(vehicle.id)

    response = client.post("/api/maintenance/records", json=record_body(plan_id, notes=notes))

    assert response.status_code == 201
    assert response.json()["notes"] == ""


def test_record_without_notes_key(client, login, vehicle):
    login()
    plan_id = insert_plan(vehicle.id)
    body = record_body(plan_id)
    del body["notes"]

    response = client.post("/api/maintenance/records", json=body)

    assert response.status_code == 201
    assert response.json()["notes"] == ""


def test_record_accepts_plan_id_as_text(client, login, vehicle):
    login()
    plan_id = insert_plan(vehicle.id)

    response = client.post("/api/maintenance/records", json=record_body(str(plan_id)))

    assert response.status_code == 201
    assert response.json()["plan_id"] == plan_id


@pytest.mark.parametrize(
    ("changes", "message"),
    [
        ({"performed_on": "2026-13-01"}, "Fecha inválida: 2026-13-01"),
        # La fecha se mira antes que el kilometraje.
        ({"performed_on": "ayer", "odometer_km": "abc"}, "Fecha inválida: ayer"),
        ({"performed_on": None}, "Falta la fecha del mantenimiento"),
        ({"performed_on": ""}, "Falta la fecha del mantenimiento"),
        ({"performed_on": "2026-06-16"}, "La fecha no puede ser futura"),
        ({"performed_on": "2026-06-16", "odometer_km": "abc"}, "La fecha no puede ser futura"),
        ({"odometer_km": "abc"}, "Kilometraje o costo inválido"),
        ({"odometer_km": "1.5"}, "Kilometraje o costo inválido"),
        ({"odometer_km": None}, "Kilometraje o costo inválido"),
        ({"odometer_km": ""}, "Kilometraje o costo inválido"),
        ({"cost_usd": "abc"}, "Kilometraje o costo inválido"),
        ({"cost_usd": None}, "Kilometraje o costo inválido"),
        ({"odometer_km": -1}, "Kilometraje o costo inválido"),
        ({"cost_usd": "-5"}, "Kilometraje o costo inválido"),
        # El kilometraje y el costo se miran antes que el taller.
        ({"cost_usd": "abc", "shop": ""}, "Kilometraje o costo inválido"),
        ({"shop": None}, "Indique el taller"),
        ({"shop": ""}, "Indique el taller"),
        ({"shop": "   "}, "Indique el taller"),
    ],
)
def test_create_record_messages(client, login, vehicle, frozen_at, changes, message):
    frozen_at(NOON)
    login()
    plan_id = insert_plan(vehicle.id)

    response = client.post("/api/maintenance/records", json=record_body(plan_id, **changes))

    assert response.status_code == 422
    assert response.json() == {"detail": message}


@pytest.mark.parametrize(
    "body",
    [
        record_body(999),
        record_body(None),
        {"performed_on": "2026-01-01"},
        # El plan se busca antes que todo lo demás.
        record_body(999, performed_on="x", shop=""),
    ],
)
def test_record_for_unknown_plan(client, login, body):
    login()

    response = client.post("/api/maintenance/records", json=body)

    assert response.status_code == 404
    assert response.json() == {"detail": "Plan no encontrado"}


def test_record_dated_today_is_accepted(client, login, vehicle, frozen_at):
    frozen_at(NOON)
    login()
    plan_id = insert_plan(vehicle.id)

    response = client.post(
        "/api/maintenance/records", json=record_body(plan_id, performed_on=TODAY)
    )

    assert response.status_code == 201


def test_record_resets_the_plan(client, login, vehicle):
    login()
    plan_id = insert_plan(vehicle.id, last_done_on="2026-01-10", last_done_km=70000)

    client.post(
        "/api/maintenance/records",
        json=record_body(plan_id, performed_on="2026-02-01", odometer_km=75000),
    )

    plan = get_plan(plan_id)
    assert plan["last_done_on"] == "2026-02-01"
    assert plan["last_done_km"] == 75000


def test_backdated_record_does_not_reset_the_plan(client, login, vehicle):
    login()
    plan_id = insert_plan(vehicle.id, last_done_on="2026-01-10", last_done_km=70000)

    response = client.post(
        "/api/maintenance/records",
        json=record_body(plan_id, performed_on="2026-01-09", odometer_km=69000),
    )

    assert response.status_code == 201
    plan = get_plan(plan_id)
    assert plan["last_done_on"] == "2026-01-10"
    assert plan["last_done_km"] == 70000


def test_record_on_the_same_day_resets_the_plan_even_with_less_km(client, login, vehicle):
    login()
    plan_id = insert_plan(vehicle.id, last_done_on="2026-01-10", last_done_km=70000)

    client.post(
        "/api/maintenance/records",
        json=record_body(plan_id, performed_on="2026-01-10", odometer_km=65000),
    )

    plan = get_plan(plan_id)
    assert plan["last_done_on"] == "2026-01-10"
    assert plan["last_done_km"] == 65000


def test_record_raises_the_vehicle_km_and_logs_a_reading(client, login, vehicle, db):
    login()
    plan_id = insert_plan(vehicle.id)

    client.post("/api/maintenance/records", json=record_body(plan_id, odometer_km=81000))

    db.refresh(vehicle)
    assert vehicle.odometer_km == 81000
    (reading,) = db.query(OdometerReading).filter_by(vehicle_id=vehicle.id).all()
    assert reading.reading_km == 81000
    assert reading.source == "maintenance"
    assert reading.recorded_at is not None


@pytest.mark.parametrize("odometer_km", [79000, 80000])
def test_record_never_lowers_the_vehicle_km(client, login, vehicle, db, odometer_km):
    login()
    plan_id = insert_plan(vehicle.id)

    response = client.post(
        "/api/maintenance/records", json=record_body(plan_id, odometer_km=odometer_km)
    )

    assert response.status_code == 201
    db.refresh(vehicle)
    assert vehicle.odometer_km == 80000
    assert db.query(OdometerReading).count() == 0


@pytest.mark.xfail(strict=True, reason="plan §8.15: el costo se redondea pasando por float")
def test_record_cost_rejects_more_than_two_decimals(client, login, vehicle):
    login()
    plan_id = insert_plan(vehicle.id)

    response = client.post("/api/maintenance/records", json=record_body(plan_id, cost_usd="2.675"))

    assert response.status_code == 422
    assert response.json() == {"detail": "Kilometraje o costo inválido"}


@pytest.mark.parametrize(
    ("changes", "message"),
    [
        ({"shop": 5}, "Indique el taller"),
        ({"notes": 5}, "Las notas deben ser texto"),
        ({"cost_usd": "nan"}, "Kilometraje o costo inválido"),
    ],
)
@pytest.mark.xfail(strict=True, reason="plan §8.10: estos valores dan 500")
def test_record_rejects_values_of_the_wrong_type(client, login, vehicle, changes, message):
    login()
    plan_id = insert_plan(vehicle.id)

    response = client.post("/api/maintenance/records", json=record_body(plan_id, **changes))

    assert response.status_code == 422
    assert response.json() == {"detail": message}


@pytest.mark.parametrize(
    ("kwargs", "message"),
    [
        ({"content": b""}, "Falta el cuerpo de la petición"),
        ({"content": b"{oil"}, "El cuerpo no es JSON válido"),
        ({"json": [1, 2]}, "El cuerpo debe ser un objeto JSON"),
    ],
)
@pytest.mark.parametrize("route", ["plans", "records"])
@pytest.mark.xfail(strict=True, reason="plan §8.10: un cuerpo que no es un objeto JSON da 500")
def test_body_must_be_a_json_object(client, login, vehicle, route, kwargs, message):
    login(role="fleet_manager")
    url = {
        "plans": f"/api/maintenance/vehicles/{vehicle.id}/plans",
        "records": "/api/maintenance/records",
    }[route]
    if "content" in kwargs:
        kwargs = {**kwargs, "headers": {"Content-Type": "application/json"}}

    response = client.post(url, **kwargs)

    assert response.status_code == 422
    error = response.json()["detail"][0]
    assert error["loc"] == ["body"]
    assert error["msg"] == message


# --- La fecha de Ecuador (plan §8.6) ---


@pytest.mark.xfail(strict=True, reason="plan §8.6: compute_status usa la fecha del servidor")
def test_days_left_count_from_the_ecuador_date(client, login, vehicle, frozen_at):
    frozen_at(NIGHT)
    login()
    insert_plan(vehicle.id, interval_km=None, interval_months=1, last_done_on="2026-01-28")

    (plan,) = client.get(f"/api/maintenance/vehicles/{vehicle.id}/plans").json()

    assert plan["next_due_on"] == "2026-02-28"
    assert plan["days_left"] == 0
    assert plan["status"] == "due_soon"


@pytest.mark.xfail(strict=True, reason="plan §8.6: clean_plan usa la fecha del servidor")
def test_new_plan_defaults_to_the_ecuador_date(client, login, vehicle, frozen_at):
    frozen_at(NIGHT)
    login(role="fleet_manager")

    response = client.post(
        f"/api/maintenance/vehicles/{vehicle.id}/plans", json={"kind": "oil", "interval_km": 5000}
    )

    assert response.json()["last_done_on"] == "2026-02-28"


@pytest.mark.xfail(
    strict=True, reason="plan §8.6: los planes por defecto usan la fecha del servidor"
)
def test_default_plans_use_the_ecuador_date(client, login, vehicle, frozen_at):
    frozen_at(NIGHT)
    login(role="fleet_manager")

    response = client.post(f"/api/maintenance/vehicles/{vehicle.id}/plans/defaults")

    assert {p["last_done_on"] for p in response.json()} == {"2026-02-28"}


@pytest.mark.xfail(strict=True, reason="plan §8.6: la fecha futura se mide con la del servidor")
def test_record_dated_tomorrow_in_ecuador_is_in_the_future(client, login, vehicle, frozen_at):
    frozen_at(NIGHT)
    login()
    plan_id = insert_plan(vehicle.id)

    response = client.post(
        "/api/maintenance/records", json=record_body(plan_id, performed_on="2026-03-01")
    )

    assert response.status_code == 422
    assert response.json() == {"detail": "La fecha no puede ser futura"}


@pytest.mark.xfail(
    strict=True, reason="plan §8.6: un plan creado de noche queda con la fecha de mañana"
)
def test_plan_created_at_night_is_reset_by_a_record_of_that_day(client, login, vehicle, frozen_at):
    frozen_at(NIGHT)
    login(role="fleet_manager")
    plan = client.post(
        f"/api/maintenance/vehicles/{vehicle.id}/plans", json={"kind": "oil", "interval_km": 5000}
    ).json()

    client.post(
        "/api/maintenance/records",
        json=record_body(plan["id"], performed_on="2026-02-28", odometer_km=82000),
    )

    assert get_plan(plan["id"])["last_done_km"] == 82000
