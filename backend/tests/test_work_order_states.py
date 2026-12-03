from datetime import date, timedelta

import pytest

from app.models import Vehicle, WorkOrder
from app.services.work_orders import WorkOrderError, can_transition, next_number, transition


@pytest.mark.parametrize(
    ("current", "target", "allowed"),
    [
        ("open", "in_progress", True),
        ("open", "cancelled", True),
        ("open", "completed", False),
        ("in_progress", "completed", True),
        ("in_progress", "cancelled", True),
        ("in_progress", "open", False),
        ("completed", "open", False),
        ("completed", "in_progress", False),
        ("completed", "cancelled", False),
        ("cancelled", "open", False),
        ("cancelled", "in_progress", False),
        # Fase 0: el resto de la tabla, y un estado que no existe.
        ("open", "open", False),
        ("in_progress", "in_progress", False),
        ("completed", "completed", False),
        ("cancelled", "completed", False),
        ("cancelled", "cancelled", False),
        ("unknown", "open", False),
    ],
)
def test_allowed_transitions(current, target, allowed):
    assert can_transition(current, target) is allowed


@pytest.fixture
def vehicle(db) -> Vehicle:
    vehicle = Vehicle(plate="ABC-1234", make="Hino", model="Dutro 300", year=2020,
                      type="light_truck", base="Cuenca", odometer_km=80000, status="active")
    db.add(vehicle)
    db.commit()
    return vehicle


def make_order(db, vehicle, status="open") -> WorkOrder:
    order = WorkOrder(number=next_number(db), vehicle=vehicle, description="Frenos", status=status)
    db.add(order)
    db.commit()
    return order


def test_numbers_are_correlative(db, vehicle):
    first = make_order(db, vehicle)
    second = make_order(db, vehicle)

    assert (first.number, second.number) == (1, 2)
    assert second.code == "OT-0002"


def test_starting_puts_the_vehicle_in_the_shop(db, vehicle):
    order = make_order(db, vehicle)

    transition(db, order, "in_progress")

    assert order.status == "in_progress"
    assert order.started_at is not None
    assert vehicle.status == "in_shop"


@pytest.mark.parametrize("target", ["completed", "cancelled"])
def test_finishing_returns_the_vehicle_to_active(db, vehicle, target):
    order = make_order(db, vehicle)
    transition(db, order, "in_progress")

    transition(db, order, target)

    assert order.status == target
    assert vehicle.status == "active"


def test_vehicle_stays_in_shop_while_another_order_is_in_progress(db, vehicle):
    brakes, clutch = make_order(db, vehicle), make_order(db, vehicle)
    transition(db, brakes, "in_progress")
    transition(db, clutch, "in_progress")
    db.commit()

    transition(db, brakes, "completed")

    assert vehicle.status == "in_shop"


def test_cancelling_an_open_order_does_not_touch_the_vehicle(db, vehicle):
    vehicle.status = "out_of_service"
    order = make_order(db, vehicle)

    transition(db, order, "cancelled")

    assert vehicle.status == "out_of_service"


def test_cannot_skip_states(db, vehicle):
    order = make_order(db, vehicle)

    with pytest.raises(WorkOrderError, match="abierta no puede pasar a completada"):
        transition(db, order, "completed")


def test_cannot_go_back(db, vehicle):
    order = make_order(db, vehicle, status="completed")

    with pytest.raises(WorkOrderError):
        transition(db, order, "in_progress")


def test_dates_are_recorded(db, vehicle):
    order = make_order(db, vehicle)
    transition(db, order, "in_progress")
    transition(db, order, "completed")

    assert order.completed_at.date() >= date(2026, 1, 1)
    assert order.cancelled_at is None


# --- Fase 0: lo que hace hoy el backend, fijado antes del port. ---


@pytest.mark.parametrize(
    ("status", "target", "message"),
    [
        ("open", "completed", "Una orden abierta no puede pasar a completada"),
        ("in_progress", "in_progress", "Una orden en curso no puede pasar a en curso"),
        ("completed", "cancelled", "Una orden completada no puede pasar a cancelada"),
        ("cancelled", "in_progress", "Una orden cancelada no puede pasar a en curso"),
    ],
)
def test_a_forbidden_transition_names_both_states(db, vehicle, status, target, message):
    order = make_order(db, vehicle, status=status)

    with pytest.raises(WorkOrderError) as error:
        transition(db, order, target)

    assert str(error.value) == message
    assert order.status == status


def test_the_first_number_is_one_and_then_the_highest_plus_one(db, vehicle):
    assert next_number(db) == 1
    db.add(WorkOrder(number=7, vehicle=vehicle, description="Frenos"))
    db.commit()

    assert next_number(db) == 8


def test_the_code_does_not_truncate_large_numbers(db, vehicle):
    order = WorkOrder(number=12345, vehicle=vehicle, description="Frenos")
    db.add(order)
    db.commit()

    assert order.code == "OT-12345"


def test_cancelling_an_open_order_records_only_the_cancellation(db, vehicle):
    order = make_order(db, vehicle)

    transition(db, order, "cancelled")

    assert order.cancelled_at is not None
    assert order.cancelled_at.utcoffset() == timedelta(0)
    assert order.started_at is None
    assert order.completed_at is None
    assert vehicle.status == "active"


def test_finishing_leaves_a_vehicle_that_left_the_shop_as_it_is(db, vehicle):
    order = make_order(db, vehicle)
    transition(db, order, "in_progress")
    vehicle.status = "out_of_service"

    transition(db, order, "completed")

    assert vehicle.status == "out_of_service"


def test_cancelling_an_order_in_progress_returns_the_vehicle(db, vehicle):
    brakes, clutch = make_order(db, vehicle), make_order(db, vehicle)
    transition(db, brakes, "in_progress")
    transition(db, clutch, "in_progress")
    db.commit()

    transition(db, brakes, "cancelled")
    db.commit()
    transition(db, clutch, "cancelled")

    assert vehicle.status == "active"


@pytest.mark.xfail(
    strict=True, reason="plan §8.22: empezar una orden solo pasa a in_shop un vehículo active"
)
@pytest.mark.parametrize("status", ["out_of_service", "retired"])
def test_starting_an_order_does_not_move_a_vehicle_that_is_not_active(db, vehicle, status):
    vehicle.status = status
    order = make_order(db, vehicle)

    transition(db, order, "in_progress")

    assert order.status == "in_progress"
    assert vehicle.status == status


@pytest.mark.xfail(
    strict=True, reason="plan §8.22: terminar una orden no pone active un vehículo que no lo era"
)
@pytest.mark.parametrize("status", ["out_of_service", "retired"])
@pytest.mark.parametrize("target", ["completed", "cancelled"])
def test_finishing_an_order_does_not_activate_a_vehicle_that_was_not_active(
    db, vehicle, status, target
):
    vehicle.status = status
    order = make_order(db, vehicle)
    transition(db, order, "in_progress")

    transition(db, order, target)

    assert vehicle.status == status
