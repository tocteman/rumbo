from datetime import date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app import maintenance
from app.clock import local_today
from app.main import app
from app.models import Vehicle
from tests.conftest import PASSWORD


@pytest.fixture
def vehicle(db) -> Vehicle:
    vehicle = Vehicle(plate="ABC-1234", make="Hino", model="Dutro 300", year=2020,
                      type="light_truck", base="Cuenca", odometer_km=80000, status="active")
    db.add(vehicle)
    db.commit()
    return vehicle


@pytest.fixture
def mechanic(make_user):
    return make_user("taller@rumbo.ec", name="Luis Quezada", role="mechanic")


def create_order(client, vehicle, **extra):
    body = {"vehicle_id": vehicle.id, "description": "Revisar frenos", **extra}
    response = client.post("/api/work-orders", json=body)
    assert response.status_code == 201, response.text
    return response.json()


def test_create_order(client, login, vehicle, mechanic):
    login(role="fleet_manager")

    order = create_order(client, vehicle, priority="high", assignee_id=mechanic.id)

    assert order["code"] == "OT-0001"
    assert order["status"] == "open"
    assert order["assignee_name"] == "Luis Quezada"
    assert order["plate"] == "ABC-1234"


def test_order_must_be_assigned_to_a_mechanic(client, login, vehicle, make_user):
    login(role="fleet_manager")
    manager = make_user("otro@rumbo.ec", role="fleet_manager")

    response = client.post(
        "/api/work-orders",
        json={"vehicle_id": vehicle.id, "description": "x", "assignee_id": manager.id},
    )

    assert response.status_code == 422


def test_invalid_transition_is_rejected(client, login, vehicle):
    login(role="fleet_manager")
    order = create_order(client, vehicle)

    response = client.post(f"/api/work-orders/{order['id']}/transition", json={"to": "completed"})

    assert response.status_code == 409


def test_mechanic_only_sees_their_orders(client, login, vehicle, mechanic, make_user):
    login("jefe@rumbo.ec", role="fleet_manager")
    other = make_user("otro@rumbo.ec", role="mechanic")
    mine = create_order(client, vehicle, assignee_id=mechanic.id)
    theirs = create_order(client, vehicle, assignee_id=other.id)
    client.cookies.clear()
    client.post("/api/auth/login", json={"email": "taller@rumbo.ec", "password": PASSWORD})

    listed = client.get("/api/work-orders").json()["items"]

    assert [o["id"] for o in listed] == [mine["id"]]
    assert client.get(f"/api/work-orders/{theirs['id']}").status_code == 404


def test_list_is_paginated_newest_first(client, login, vehicle):
    login("jefe@rumbo.ec", role="fleet_manager")
    orders = [create_order(client, vehicle) for _ in range(3)]

    page = client.get("/api/work-orders", params={"page_size": 2}).json()
    rest = client.get("/api/work-orders", params={"page_size": 2, "page": 2}).json()

    assert page["total"] == 3
    assert [o["id"] for o in page["items"]] == [orders[2]["id"], orders[1]["id"]]
    assert [o["id"] for o in rest["items"]] == [orders[0]["id"]]


def test_mechanic_works_their_order_but_cannot_cancel_it(client, login, vehicle, mechanic):
    login("jefe@rumbo.ec", role="fleet_manager")
    order = create_order(client, vehicle, assignee_id=mechanic.id)
    client.cookies.clear()
    client.post("/api/auth/login", json={"email": "taller@rumbo.ec", "password": PASSWORD})
    url = f"/api/work-orders/{order['id']}"

    started = client.post(f"{url}/transition", json={"to": "in_progress"})
    costs = client.patch(url, json={"labor_usd": "45.00", "parts_usd": "120.50"})
    reassign = client.patch(url, json={"assignee_id": None})
    cancel = client.post(f"{url}/transition", json={"to": "cancelled"})

    assert started.json()["status"] == "in_progress"
    assert costs.json()["total_usd"] == "165.50"
    assert reassign.status_code == 403
    assert cancel.status_code == 403


def test_completing_an_order_with_a_plan_registers_the_maintenance(client, login, vehicle):
    login(role="fleet_manager")
    repo = maintenance.MaintenanceRepository()
    plan_id = repo.insert_plan(vehicle.id, "brakes", 20000, 6, "2026-03-01", 70000)
    repo.close()
    order = create_order(client, vehicle, plan_id=plan_id)
    url = f"/api/work-orders/{order['id']}"
    client.post(f"{url}/transition", json={"to": "in_progress"})
    client.patch(url, json={"labor_usd": "60", "parts_usd": "180"})

    client.post(f"{url}/transition", json={"to": "completed", "odometer_km": 80500})

    records = client.get(f"/api/maintenance/vehicles/{vehicle.id}/records").json()
    assert len(records) == 1
    assert records[0]["cost_usd"] == "240.00"
    assert records[0]["odometer_km"] == 80500
    assert records[0]["notes"].startswith("OT-0001")
    plans = client.get(f"/api/maintenance/vehicles/{vehicle.id}/plans").json()
    assert plans[0]["last_done_km"] == 80500
    assert plans[0]["last_done_on"] <= date.today().isoformat()


def test_plan_must_belong_to_the_vehicle(client, login, vehicle, db):
    login(role="fleet_manager")
    other = Vehicle(plate="XYZ-9999", make="Hino", model="Dutro 300", year=2020,
                    type="light_truck", base="Cuenca", odometer_km=1000)
    db.add(other)
    db.commit()
    repo = maintenance.MaintenanceRepository()
    plan_id = repo.insert_plan(other.id, "oil", 7000, 4, "2026-03-01", 500)
    repo.close()

    response = client.post(
        "/api/work-orders",
        json={"vehicle_id": vehicle.id, "description": "Aceite", "plan_id": plan_id},
    )

    assert response.status_code == 422


def test_closed_orders_cannot_be_edited(client, login, vehicle):
    login(role="fleet_manager")
    order = create_order(client, vehicle)
    client.post(f"/api/work-orders/{order['id']}/transition", json={"to": "cancelled"})

    response = client.patch(f"/api/work-orders/{order['id']}", json={"priority": "low"})

    assert response.status_code == 409


# --- Fase 0: lo que hace hoy el backend, fijado antes del port. ---

ORDER_NOT_FOUND = "Orden de trabajo no encontrada"


def utc_offset(value: str):
    return datetime.fromisoformat(value).utcoffset()


def switch_to(client, email):
    """Cierra la sesión actual y entra con otro usuario ya creado."""
    client.cookies.clear()
    response = client.post("/api/auth/login", json={"email": email, "password": PASSWORD})
    assert response.status_code == 200


def insert_plan(vehicle, kind="brakes", last_done_on="2026-01-01", last_done_km=70000):
    repo = maintenance.MaintenanceRepository()
    try:
        return repo.insert_plan(vehicle.id, kind, 20000, 6, last_done_on, last_done_km)
    finally:
        repo.close()


def records_of(client, vehicle):
    return client.get(f"/api/maintenance/vehicles/{vehicle.id}/records").json()


@pytest.fixture
def other_vehicle(db) -> Vehicle:
    vehicle = Vehicle(plate="XYZ-9999", make="Isuzu", model="NPR", year=2019,
                      type="light_truck", base="Guayaquil", odometer_km=1000, status="active")
    db.add(vehicle)
    db.commit()
    return vehicle


@pytest.mark.parametrize(
    ("method", "url"),
    [
        ("get", "/api/work-orders/mechanics"),
        ("get", "/api/work-orders"),
        ("post", "/api/work-orders"),
        ("get", "/api/work-orders/1"),
        ("patch", "/api/work-orders/1"),
        ("post", "/api/work-orders/1/transition"),
    ],
)
def test_every_route_requires_a_session(client, method, url):
    response = client.request(method, url, json={})

    assert response.status_code == 401
    assert response.json() == {"detail": "Sesión no válida o expirada"}


# GET /api/work-orders/{id}


def test_order_has_the_full_shape(client, login, vehicle):
    login(role="fleet_manager")
    created = create_order(client, vehicle)

    order = client.get(f"/api/work-orders/{created['id']}").json()

    opened_at = order.pop("opened_at")
    assert utc_offset(opened_at) == timedelta(0)
    assert order == {
        "id": created["id"],
        "number": 1,
        "code": "OT-0001",
        "vehicle_id": vehicle.id,
        "plate": "ABC-1234",
        "plan_id": None,
        "description": "Revisar frenos",
        "priority": "medium",
        "status": "open",
        "assignee_id": None,
        "assignee_name": None,
        "labor_usd": "0.00",
        "parts_usd": "0.00",
        "total_usd": "0.00",
        "started_at": None,
        "completed_at": None,
        "cancelled_at": None,
    }


def test_unknown_order_is_not_found(client, login):
    login(role="fleet_manager")

    response = client.get("/api/work-orders/999")

    assert response.status_code == 404
    assert response.json() == {"detail": ORDER_NOT_FOUND}


def test_order_id_must_be_an_integer(client, login):
    login(role="fleet_manager")

    response = client.get("/api/work-orders/abc")

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == ["path", "order_id"]


def test_a_mechanic_gets_404_for_someone_elses_order(client, login, vehicle, mechanic):
    login("jefe@rumbo.ec", role="fleet_manager")
    order = create_order(client, vehicle)
    switch_to(client, "taller@rumbo.ec")

    url = f"/api/work-orders/{order['id']}"
    responses = [
        client.get(url),
        client.patch(url, json={"labor_usd": "10"}),
        client.post(f"{url}/transition", json={"to": "in_progress"}),
    ]

    for response in responses:
        assert response.status_code == 404
        assert response.json() == {"detail": ORDER_NOT_FOUND}


# GET /api/work-orders/mechanics


def test_mechanics_lists_active_mechanics_by_name(client, login, make_user):
    login(role="fleet_manager")
    zoila = make_user("zoila@rumbo.ec", name="Zoila Ortiz", role="mechanic")
    luis = make_user("luis@rumbo.ec", name="Luis Quezada", role="mechanic")
    make_user("inactivo@rumbo.ec", name="Andrés Mora", role="mechanic", active=False)
    make_user("jefe2@rumbo.ec", name="Bruno Jara", role="fleet_manager")

    response = client.get("/api/work-orders/mechanics")

    assert response.status_code == 200
    assert response.json() == [
        {"id": luis.id, "name": "Luis Quezada"},
        {"id": zoila.id, "name": "Zoila Ortiz"},
    ]


def test_admin_can_list_mechanics(client, login):
    login(role="admin")

    assert client.get("/api/work-orders/mechanics").status_code == 200


def test_a_mechanic_cannot_list_mechanics(client, login):
    login(role="mechanic")

    response = client.get("/api/work-orders/mechanics")

    assert response.status_code == 403
    assert response.json() == {"detail": "No tiene permiso para esta acción"}


# GET /api/work-orders


def test_list_has_the_page_shape(client, login, vehicle):
    login(role="fleet_manager")
    order = create_order(client, vehicle)

    page = client.get("/api/work-orders").json()

    assert set(page) == {"items", "total", "page", "page_size"}
    assert (page["total"], page["page"], page["page_size"]) == (1, 1, 10)
    assert page["items"] == [client.get(f"/api/work-orders/{order['id']}").json()]


def test_list_filters_by_status(client, login, vehicle):
    login(role="fleet_manager")
    first, second, third = (create_order(client, vehicle) for _ in range(3))
    client.post(f"/api/work-orders/{second['id']}/transition", json={"to": "in_progress"})
    client.post(f"/api/work-orders/{third['id']}/transition", json={"to": "cancelled"})

    def ids(status):
        return [o["id"] for o in client.get("/api/work-orders", params={"status": status})
                .json()["items"]]

    assert ids("open") == [first["id"]]
    assert ids("in_progress") == [second["id"]]
    assert ids("cancelled") == [third["id"]]
    assert ids("completed") == []


def test_list_filters_by_vehicle(client, login, vehicle, other_vehicle):
    login(role="fleet_manager")
    mine = create_order(client, vehicle)
    theirs = create_order(client, other_vehicle)

    page = client.get("/api/work-orders", params={"vehicle_id": other_vehicle.id}).json()
    ignored = client.get("/api/work-orders", params={"vehicle_id": 0}).json()

    assert [o["id"] for o in page["items"]] == [theirs["id"]]
    assert page["total"] == 1
    assert [o["id"] for o in ignored["items"]] == [theirs["id"], mine["id"]]


@pytest.mark.parametrize(
    ("params", "loc"),
    [
        ({"status": "done"}, ["query", "status"]),
        ({"vehicle_id": "abc"}, ["query", "vehicle_id"]),
        ({"page": 0}, ["query", "page"]),
        ({"page_size": 0}, ["query", "page_size"]),
        ({"page_size": 101}, ["query", "page_size"]),
    ],
)
def test_list_rejects_bad_query_params(client, login, params, loc):
    login(role="fleet_manager")

    response = client.get("/api/work-orders", params=params)

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == loc


# POST /api/work-orders


def test_creating_an_order_returns_201_with_the_order(client, login, vehicle, mechanic):
    login(role="admin")

    response = client.post(
        "/api/work-orders",
        json={"vehicle_id": vehicle.id, "description": "Revisar frenos",
              "assignee_id": mechanic.id},
    )

    assert response.status_code == 201
    order = response.json()
    assert order["priority"] == "medium"
    assert order["status"] == "open"
    assert order["assignee_id"] == mechanic.id
    assert order["plan_id"] is None
    assert utc_offset(order["opened_at"]) == timedelta(0)
    assert order["started_at"] is None


def test_a_mechanic_cannot_create_orders(client, login, vehicle):
    login(role="mechanic")

    response = client.post(
        "/api/work-orders", json={"vehicle_id": vehicle.id, "description": "Frenos"}
    )

    assert response.status_code == 403
    assert response.json() == {"detail": "No tiene permiso para esta acción"}


def test_creating_an_order_for_an_unknown_vehicle_is_404(client, login, mechanic):
    login(role="fleet_manager")

    # El vehículo se comprueba antes que el mecánico.
    response = client.post(
        "/api/work-orders",
        json={"vehicle_id": 999, "description": "Frenos", "assignee_id": 999},
    )

    assert response.status_code == 404
    assert response.json() == {"detail": "Vehículo no encontrado"}


def test_a_retired_vehicle_cannot_get_orders(client, login, vehicle, db):
    login(role="fleet_manager")
    vehicle.status = "retired"
    db.commit()

    # La baja se comprueba antes que el mecánico.
    response = client.post(
        "/api/work-orders",
        json={"vehicle_id": vehicle.id, "description": "Frenos", "assignee_id": 999},
    )

    assert response.status_code == 409
    assert response.json() == {"detail": "El vehículo está dado de baja"}


@pytest.mark.parametrize("assignee", ["missing", "inactive", "manager"])
def test_order_is_assigned_to_an_active_mechanic(client, login, vehicle, make_user, assignee):
    login(role="fleet_manager")
    if assignee == "missing":
        assignee_id = 999
    elif assignee == "inactive":
        assignee_id = make_user("x@rumbo.ec", role="mechanic", active=False).id
    else:
        assignee_id = make_user("x@rumbo.ec", role="fleet_manager").id

    # El mecánico se comprueba antes que el plan.
    response = client.post(
        "/api/work-orders",
        json={"vehicle_id": vehicle.id, "description": "Frenos", "assignee_id": assignee_id,
              "plan_id": 999},
    )

    assert response.status_code == 422
    assert response.json() == {"detail": "La orden se asigna a un mecánico activo"}


@pytest.mark.parametrize("plan", ["missing", "other_vehicle"])
def test_plan_must_exist_and_belong_to_the_vehicle(client, login, vehicle, other_vehicle, plan):
    login(role="fleet_manager")
    plan_id = 999 if plan == "missing" else insert_plan(other_vehicle)

    response = client.post(
        "/api/work-orders",
        json={"vehicle_id": vehicle.id, "description": "Frenos", "plan_id": plan_id},
    )

    assert response.status_code == 422
    assert response.json() == {"detail": "El plan no corresponde a este vehículo"}


def test_an_order_can_be_linked_to_a_plan_of_its_vehicle(client, login, vehicle):
    login(role="fleet_manager")
    plan_id = insert_plan(vehicle)

    order = create_order(client, vehicle, plan_id=plan_id)

    assert order["plan_id"] == plan_id


def test_numbers_follow_the_highest_one(client, login, vehicle):
    login(role="fleet_manager")

    codes = [create_order(client, vehicle)["code"] for _ in range(3)]

    assert codes == ["OT-0001", "OT-0002", "OT-0003"]


@pytest.mark.parametrize(
    ("body", "loc"),
    [
        ({"description": "Frenos"}, ["body", "vehicle_id"]),
        ({"vehicle_id": "abc", "description": "Frenos"}, ["body", "vehicle_id"]),
        ({"vehicle_id": 1}, ["body", "description"]),
        ({"vehicle_id": 1, "description": ""}, ["body", "description"]),
        ({"vehicle_id": 1, "description": "x" * 501}, ["body", "description"]),
        ({"vehicle_id": 1, "description": "Frenos", "priority": "urgent"}, ["body", "priority"]),
        ({"vehicle_id": 1, "description": "Frenos", "status": "completed"}, ["body", "status"]),
    ],
)
def test_create_rejects_a_bad_body(client, login, vehicle, body, loc):
    login(role="fleet_manager")

    response = client.post("/api/work-orders", json=body)

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == loc


# PATCH /api/work-orders/{id}


def test_a_manager_edits_an_order(client, login, vehicle, mechanic):
    login(role="fleet_manager")
    plan_id = insert_plan(vehicle)
    order = create_order(client, vehicle, assignee_id=mechanic.id)
    url = f"/api/work-orders/{order['id']}"

    response = client.patch(
        url,
        json={"description": "Cambiar pastillas", "priority": "high", "plan_id": plan_id,
              "assignee_id": None},
    )

    assert response.status_code == 200
    saved = client.get(url).json()
    assert saved["description"] == "Cambiar pastillas"
    assert saved["priority"] == "high"
    assert saved["plan_id"] == plan_id
    assert saved["assignee_id"] is None
    assert saved["assignee_name"] is None


def test_a_manager_unlinks_the_plan_and_assigns_a_mechanic(client, login, vehicle, mechanic):
    login(role="fleet_manager")
    order = create_order(client, vehicle, plan_id=insert_plan(vehicle))
    url = f"/api/work-orders/{order['id']}"

    client.patch(url, json={"plan_id": None, "assignee_id": mechanic.id})

    saved = client.get(url).json()
    assert saved["plan_id"] is None
    assert saved["assignee_name"] == "Luis Quezada"


def test_saved_costs_come_back_with_two_decimals(client, login, vehicle):
    login(role="fleet_manager")
    order = create_order(client, vehicle)
    url = f"/api/work-orders/{order['id']}"

    client.patch(url, json={"labor_usd": "60", "parts_usd": 45.5})

    saved = client.get(url).json()
    assert (saved["labor_usd"], saved["parts_usd"], saved["total_usd"]) == (
        "60.00", "45.50", "105.50"
    )


def test_an_empty_patch_changes_nothing(client, login, vehicle):
    login(role="fleet_manager")
    order = create_order(client, vehicle)
    url = f"/api/work-orders/{order['id']}"
    before = client.get(url).json()

    response = client.patch(url, json={})

    assert response.status_code == 200
    assert client.get(url).json() == before


def test_a_mechanic_only_records_costs(client, login, vehicle, mechanic):
    login("jefe@rumbo.ec", role="fleet_manager")
    order = create_order(client, vehicle, assignee_id=mechanic.id)
    switch_to(client, "taller@rumbo.ec")
    url = f"/api/work-orders/{order['id']}"

    costs = client.patch(url, json={"labor_usd": "10.00"})
    mixed = client.patch(url, json={"labor_usd": "20.00", "description": "Otra cosa"})

    assert costs.status_code == 200
    assert mixed.status_code == 403
    assert mixed.json() == {"detail": "Solo puede registrar los costos"}
    assert client.get(url).json()["labor_usd"] == "10.00"


def test_unknown_order_cannot_be_edited(client, login):
    login(role="fleet_manager")

    response = client.patch("/api/work-orders/999", json={"priority": "low"})

    assert response.status_code == 404
    assert response.json() == {"detail": ORDER_NOT_FOUND}


@pytest.mark.parametrize("closing", [["cancelled"], ["in_progress", "completed"]])
def test_closed_orders_cannot_be_edited_message(client, login, vehicle, closing):
    login(role="fleet_manager")
    order = create_order(client, vehicle)
    url = f"/api/work-orders/{order['id']}"
    for to in closing:
        client.post(f"{url}/transition", json={"to": to})

    response = client.patch(url, json={"labor_usd": "5"})

    assert response.status_code == 409
    assert response.json() == {"detail": "La orden ya está cerrada"}


def test_a_mechanic_gets_403_before_409_on_a_closed_order(client, login, vehicle, mechanic):
    login("jefe@rumbo.ec", role="fleet_manager")
    order = create_order(client, vehicle, assignee_id=mechanic.id)
    client.post(f"/api/work-orders/{order['id']}/transition", json={"to": "cancelled"})
    switch_to(client, "taller@rumbo.ec")

    response = client.patch(f"/api/work-orders/{order['id']}", json={"assignee_id": None})

    assert response.status_code == 403
    assert response.json() == {"detail": "Solo puede registrar los costos"}


def test_patch_checks_the_assignee(client, login, vehicle, make_user):
    login(role="fleet_manager")
    manager = make_user("otro@rumbo.ec", role="fleet_manager")
    order = create_order(client, vehicle)

    response = client.patch(f"/api/work-orders/{order['id']}", json={"assignee_id": manager.id})

    assert response.status_code == 422
    assert response.json() == {"detail": "La orden se asigna a un mecánico activo"}


def test_patch_checks_the_plan(client, login, vehicle, other_vehicle):
    login(role="fleet_manager")
    order = create_order(client, vehicle)

    response = client.patch(
        f"/api/work-orders/{order['id']}", json={"plan_id": insert_plan(other_vehicle)}
    )

    assert response.status_code == 422
    assert response.json() == {"detail": "El plan no corresponde a este vehículo"}


@pytest.mark.parametrize(
    ("body", "loc"),
    [
        ({"labor_usd": "1.005"}, ["body", "labor_usd"]),
        ({"labor_usd": -1}, ["body", "labor_usd"]),
        ({"parts_usd": "abc"}, ["body", "parts_usd"]),
        ({"parts_usd": "NaN"}, ["body", "parts_usd"]),
        ({"description": ""}, ["body", "description"]),
        ({"priority": "urgent"}, ["body", "priority"]),
        ({"status": "completed"}, ["body", "status"]),
    ],
)
def test_patch_rejects_a_bad_body(client, login, vehicle, body, loc):
    login(role="fleet_manager")
    order = create_order(client, vehicle)

    response = client.patch(f"/api/work-orders/{order['id']}", json=body)

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == loc


@pytest.mark.xfail(strict=True, reason="plan §8.9: null en un PATCH da 422, no 500")
@pytest.mark.parametrize("field", ["description", "priority", "labor_usd", "parts_usd"])
def test_null_in_a_patch_field_is_rejected(client, login, vehicle, field):
    login(role="fleet_manager")
    order = create_order(client, vehicle)

    response = client.patch(f"/api/work-orders/{order['id']}", json={field: None})

    assert response.status_code == 422
    error = response.json()["detail"][0]
    assert error["loc"] == ["body", field]
    assert error["msg"].removeprefix("Value error, ") == f"{field} no puede ser nulo"


@pytest.mark.xfail(strict=True, reason="plan §8.9: null en un PATCH da 422, no 500")
def test_a_mechanic_sending_null_costs_gets_422(client, login, vehicle, mechanic):
    login("jefe@rumbo.ec", role="fleet_manager")
    order = create_order(client, vehicle, assignee_id=mechanic.id)
    switch_to(client, "taller@rumbo.ec")

    response = client.patch(f"/api/work-orders/{order['id']}", json={"labor_usd": None})

    assert response.status_code == 422
    error = response.json()["detail"][0]
    assert error["loc"] == ["body", "labor_usd"]
    assert error["msg"].removeprefix("Value error, ") == "labor_usd no puede ser nulo"


@pytest.mark.xfail(strict=True, reason="plan §8.24: el dinero sale siempre con dos decimales")
def test_a_new_order_returns_money_with_two_decimals(client, login, vehicle):
    login(role="fleet_manager")

    order = create_order(client, vehicle)

    assert (order["labor_usd"], order["parts_usd"], order["total_usd"]) == (
        "0.00", "0.00", "0.00"
    )


@pytest.mark.xfail(strict=True, reason="plan §8.24: el dinero sale siempre con dos decimales")
def test_a_patch_returns_money_with_two_decimals(client, login, vehicle):
    login(role="fleet_manager")
    order = create_order(client, vehicle)

    response = client.patch(
        f"/api/work-orders/{order['id']}", json={"labor_usd": "60", "parts_usd": 45.5}
    )

    saved = response.json()
    assert (saved["labor_usd"], saved["parts_usd"], saved["total_usd"]) == (
        "60.00", "45.50", "105.50"
    )


# POST /api/work-orders/{id}/transition


@pytest.mark.parametrize(
    ("steps", "to", "message"),
    [
        ([], "completed", "Una orden abierta no puede pasar a completada"),
        (["in_progress"], "in_progress", "Una orden en curso no puede pasar a en curso"),
        (["in_progress", "completed"], "cancelled",
         "Una orden completada no puede pasar a cancelada"),
        (["cancelled"], "in_progress", "Una orden cancelada no puede pasar a en curso"),
    ],
)
def test_a_forbidden_transition_says_why(client, login, vehicle, steps, to, message):
    login(role="fleet_manager")
    order = create_order(client, vehicle)
    url = f"/api/work-orders/{order['id']}/transition"
    for step in steps:
        assert client.post(url, json={"to": step}).status_code == 200

    response = client.post(url, json={"to": to})

    assert response.status_code == 409
    assert response.json() == {"detail": message}


def test_a_mechanic_cannot_cancel_message(client, login, vehicle, mechanic):
    login("jefe@rumbo.ec", role="fleet_manager")
    order = create_order(client, vehicle, assignee_id=mechanic.id)
    switch_to(client, "taller@rumbo.ec")

    response = client.post(f"/api/work-orders/{order['id']}/transition", json={"to": "cancelled"})

    assert response.status_code == 403
    assert response.json() == {"detail": "Solo el jefe de flota cancela órdenes"}


def test_unknown_order_cannot_change_status(client, login):
    login(role="fleet_manager")

    response = client.post("/api/work-orders/999/transition", json={"to": "in_progress"})

    assert response.status_code == 404
    assert response.json() == {"detail": ORDER_NOT_FOUND}


@pytest.mark.parametrize(
    ("body", "loc"),
    [
        ({}, ["body", "to"]),
        ({"to": "open"}, ["body", "to"]),
        ({"to": "completed", "odometer_km": -1}, ["body", "odometer_km"]),
        ({"to": "completed", "odometer_km": "abc"}, ["body", "odometer_km"]),
    ],
)
def test_transition_rejects_a_bad_body(client, login, vehicle, body, loc):
    login(role="fleet_manager")
    order = create_order(client, vehicle)

    response = client.post(f"/api/work-orders/{order['id']}/transition", json=body)

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == loc


def test_transition_ignores_extra_fields(client, login, vehicle):
    login(role="fleet_manager")
    order = create_order(client, vehicle)

    response = client.post(
        f"/api/work-orders/{order['id']}/transition", json={"to": "in_progress", "foo": 1}
    )

    assert response.status_code == 200
    assert response.json()["status"] == "in_progress"


def test_transition_returns_the_order_with_its_dates(client, login, vehicle):
    login(role="fleet_manager")
    order = create_order(client, vehicle)
    url = f"/api/work-orders/{order['id']}/transition"

    started = client.post(url, json={"to": "in_progress"}).json()
    completed = client.post(url, json={"to": "completed"}).json()

    assert started["status"] == "in_progress"
    assert utc_offset(started["started_at"]) == timedelta(0)
    assert completed["status"] == "completed"
    assert utc_offset(completed["completed_at"]) == timedelta(0)
    assert completed["cancelled_at"] is None


def test_completing_without_a_plan_registers_nothing(client, login, vehicle):
    login(role="fleet_manager")
    order = create_order(client, vehicle)
    url = f"/api/work-orders/{order['id']}/transition"
    client.post(url, json={"to": "in_progress"})

    response = client.post(url, json={"to": "completed", "odometer_km": 90000})

    assert response.status_code == 200
    assert records_of(client, vehicle) == []
    assert client.get(f"/api/vehicles/{vehicle.id}").json()["odometer_km"] == 80000


def test_completing_with_a_plan_fills_the_record(client, login, vehicle):
    login(role="fleet_manager")
    plan_id = insert_plan(vehicle)
    order = create_order(client, vehicle, plan_id=plan_id, description="Cambiar pastillas")
    url = f"/api/work-orders/{order['id']}"
    client.post(f"{url}/transition", json={"to": "in_progress"})
    client.patch(url, json={"labor_usd": "45.50", "parts_usd": "100"})

    client.post(f"{url}/transition", json={"to": "completed"})

    [record] = records_of(client, vehicle)
    assert record["plan_id"] == plan_id
    assert record["kind"] == "brakes"
    assert record["shop"] == "Taller interno"
    assert record["performed_on"] == local_today().isoformat()
    # Sin odometer_km, el registro usa el kilometraje del vehículo.
    assert record["odometer_km"] == 80000
    assert record["cost_usd"] == "145.50"
    assert record["notes"] == "OT-0001: Cambiar pastillas"


def test_completing_with_a_higher_km_raises_the_vehicle_km(client, login, vehicle):
    login(role="fleet_manager")
    order = create_order(client, vehicle, plan_id=insert_plan(vehicle))
    url = f"/api/work-orders/{order['id']}/transition"
    client.post(url, json={"to": "in_progress"})

    client.post(url, json={"to": "completed", "odometer_km": 81000})

    assert client.get(f"/api/vehicles/{vehicle.id}").json()["odometer_km"] == 81000


def test_completing_with_a_lower_km_keeps_the_vehicle_km(client, login, vehicle):
    login(role="fleet_manager")
    plan_id = insert_plan(vehicle)
    order = create_order(client, vehicle, plan_id=plan_id)
    url = f"/api/work-orders/{order['id']}/transition"
    client.post(url, json={"to": "in_progress"})

    client.post(url, json={"to": "completed", "odometer_km": 75000})

    assert client.get(f"/api/vehicles/{vehicle.id}").json()["odometer_km"] == 80000
    assert records_of(client, vehicle)[0]["odometer_km"] == 75000
    plans = client.get(f"/api/maintenance/vehicles/{vehicle.id}/plans").json()
    assert plans[0]["last_done_km"] == 75000


def test_odometer_km_is_ignored_when_not_completing(client, login, vehicle):
    login(role="fleet_manager")
    order = create_order(client, vehicle, plan_id=insert_plan(vehicle))

    client.post(
        f"/api/work-orders/{order['id']}/transition", json={"to": "in_progress", "odometer_km": 1}
    )

    assert records_of(client, vehicle) == []
    assert client.get(f"/api/vehicles/{vehicle.id}").json()["odometer_km"] == 80000


def test_completing_late_in_the_evening_uses_ecuadors_date(client, login, vehicle, frozen_at):
    # 03:30 UTC del 1 de marzo son las 22:30 del 28 de febrero en Ecuador.
    frozen_at("2026-03-01T03:30:00Z")
    login(role="fleet_manager")
    order = create_order(client, vehicle, plan_id=insert_plan(vehicle, last_done_on="2026-01-01"))
    url = f"/api/work-orders/{order['id']}/transition"
    client.post(url, json={"to": "in_progress"})

    response = client.post(url, json={"to": "completed", "odometer_km": 80500})

    assert response.status_code == 200
    assert records_of(client, vehicle)[0]["performed_on"] == "2026-02-28"
    plans = client.get(f"/api/maintenance/vehicles/{vehicle.id}/plans").json()
    assert (plans[0]["last_done_on"], plans[0]["last_done_km"]) == ("2026-02-28", 80500)


@pytest.mark.xfail(
    strict=True, reason="plan §8.21: completar una orden y registrar el servicio es atómico"
)
def test_if_the_record_fails_the_order_stays_in_progress(login, vehicle, monkeypatch):
    client = TestClient(app, raise_server_exceptions=False)
    user = login(role="fleet_manager")
    client.post("/api/auth/login", json={"email": user.email, "password": PASSWORD})
    order = create_order(client, vehicle, plan_id=insert_plan(vehicle))
    url = f"/api/work-orders/{order['id']}"
    client.post(f"{url}/transition", json={"to": "in_progress"})

    def broken_register_record(*args, **kwargs):
        raise RuntimeError("la base no responde")

    monkeypatch.setattr(maintenance, "register_record", broken_register_record)

    response = client.post(f"{url}/transition", json={"to": "completed"})

    assert response.status_code == 500
    assert client.get(url).json()["status"] == "in_progress"
    assert records_of(client, vehicle) == []
    assert client.get(f"/api/vehicles/{vehicle.id}").json()["status"] == "in_shop"
