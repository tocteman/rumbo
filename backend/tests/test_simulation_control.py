from datetime import UTC, datetime, timedelta

import pytest

from app.config import settings
from app.services import simulation
from app.services.simulation import SimulationControl
from app.simulator import requested_speed

NOW = datetime(2026, 12, 4, 15, 0, tzinfo=UTC)
KEY = {"X-Device-Key": settings.device_key}


@pytest.fixture(autouse=True)
def fresh_control(monkeypatch):
    # El control vive en memoria del proceso: cada prueba arranca sin aceleración.
    monkeypatch.setattr(simulation, "control", SimulationControl())


def test_a_boost_lasts_one_hour():
    control = SimulationControl()
    control.set(30, "Gabriela Peña", NOW)

    assert control.current(NOW + timedelta(minutes=59)).speed == 30
    assert control.current(NOW + timedelta(hours=1)) is None


def test_asking_again_extends_the_hour():
    control = SimulationControl()
    control.set(30, "Gabriela Peña", NOW)
    control.set(60, "Gabriela Peña", NOW + timedelta(minutes=50))

    boost = control.current(NOW + timedelta(minutes=90))
    assert boost.speed == 60
    assert boost.until == NOW + timedelta(minutes=110)


def test_normal_speed_removes_the_boost():
    control = SimulationControl()
    control.set(30, "Gabriela Peña", NOW)

    assert control.set(1, "Gabriela Peña", NOW) is None
    assert control.current(NOW) is None


def test_only_the_offered_speeds():
    with pytest.raises(ValueError):
        SimulationControl().set(1000, "Gabriela Peña", NOW)


def test_an_admin_speeds_it_up_and_the_simulator_is_told(client, login):
    login(role="admin", name="Gabriela Peña")

    response = client.put("/api/live/simulation", json={"speed": 30})

    assert response.status_code == 200
    body = response.json()
    assert body["speed"] == 30
    assert body["set_by"] == "Gabriela Peña"
    assert client.get("/api/live/simulation").json()["speed"] == 30
    assert client.get("/api/telemetry/simulation", headers=KEY).json() == {"speed": 30}


def test_without_a_boost_the_simulator_keeps_its_own_speed(client):
    assert client.get("/api/telemetry/simulation", headers=KEY).json() == {"speed": None}


@pytest.mark.parametrize("role", ["fleet_manager", "mechanic"])
def test_only_admins_see_or_change_the_speed(client, login, role):
    login(role=role)

    assert client.get("/api/live/simulation").status_code == 403
    assert client.put("/api/live/simulation", json={"speed": 30}).status_code == 403


def test_a_speed_not_offered_is_refused(client, login):
    login(role="admin")

    assert client.put("/api/live/simulation", json={"speed": 1000}).status_code == 422


def test_the_simulator_asks_for_the_speed():
    class Api:
        def __init__(self, speed):
            self.speed = speed

        def call(self, method, path, payload=None):
            assert (method, path) == ("GET", "/simulation")
            return {"speed": self.speed}

    assert requested_speed(Api(None), default=1.0) == 1.0
    assert requested_speed(Api(60), default=1.0) == 60.0
    assert requested_speed(Api(None), default=30.0) == 30.0


# --- Fase 0: lo que hace hoy el control de velocidad, antes del port. ---


def test_a_speed_not_offered_says_which(client, login):
    login(role="admin")

    response = client.put("/api/live/simulation", json={"speed": 1000})

    assert (response.status_code, response.json()) == (
        422,
        {"detail": "Velocidad no permitida: 1000"},
    )
    with pytest.raises(ValueError) as error:
        SimulationControl().set(7, "Gabriela Peña", NOW)
    assert str(error.value) == "Velocidad no permitida: 7"


@pytest.mark.parametrize("speed", [10.5, "rápido", None])
def test_a_speed_that_is_not_a_whole_number_is_refused(client, login, speed):
    login(role="admin")

    response = client.put("/api/live/simulation", json={"speed": speed})

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == ["body", "speed"]


def test_a_missing_speed_is_refused(client, login):
    login(role="admin")

    response = client.put("/api/live/simulation", json={})

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == ["body", "speed"]


def test_a_speed_as_text_and_extra_fields_are_accepted(client, login):
    login(role="admin", name="Gabriela Peña")

    response = client.put("/api/live/simulation", json={"speed": "30", "note": "demo"})

    assert response.status_code == 200
    assert response.json()["speed"] == 30


def test_without_a_boost_everything_is_empty(client, login):
    login(role="admin")

    response = client.get("/api/live/simulation")

    assert response.json() == {"speed": None, "until": None, "set_by": None}


def test_a_boost_lasts_one_hour_through_the_api(client, login, frozen_at):
    start = frozen_at("2026-12-04T15:00:00Z")
    login(role="admin", name="Gabriela Peña")

    body = client.put("/api/live/simulation", json={"speed": 60}).json()

    until = datetime.fromisoformat(body["until"].replace("Z", "+00:00"))
    assert until == start + timedelta(hours=1)
    assert body["set_by"] == "Gabriela Peña"
    frozen_at("2026-12-04T16:00:00Z")
    assert client.get("/api/live/simulation").json() == {
        "speed": None,
        "until": None,
        "set_by": None,
    }
    assert client.get("/api/telemetry/simulation", headers=KEY).json() == {"speed": None}


def test_normal_speed_through_the_api_removes_the_boost(client, login):
    login(role="admin")
    client.put("/api/live/simulation", json={"speed": 30})

    response = client.put("/api/live/simulation", json={"speed": 1})

    assert response.json() == {"speed": None, "until": None, "set_by": None}
    assert client.get("/api/telemetry/simulation", headers=KEY).json() == {"speed": None}


def test_changing_the_speed_is_published_to_the_live_view(client, login, monkeypatch):
    from app.api import live

    published = []
    monkeypatch.setattr(live.broadcaster, "publish", lambda name, data: published.append(name))
    login(role="admin")

    client.put("/api/live/simulation", json={"speed": 30})
    client.put("/api/live/simulation", json={"speed": 1})
    client.put("/api/live/simulation", json={"speed": 1000})

    assert published == ["simulation", "simulation"]


def test_the_speed_control_needs_a_session(client):
    for method in ("GET", "PUT"):
        response = client.request(method, "/api/live/simulation", json={"speed": 30})
        assert (response.status_code, response.json()) == (
            401,
            {"detail": "Sesión no válida o expirada"},
        )


def test_a_non_admin_is_refused_before_the_body(client, login):
    login(role="fleet_manager")

    response = client.put("/api/live/simulation", json={})

    assert (response.status_code, response.json()) == (
        403,
        {"detail": "No tiene permiso para esta acción"},
    )


def test_the_simulator_keeps_its_speed_if_the_api_refuses():
    from app.simulator import ApiError

    class Api:
        def call(self, method, path, payload=None):
            raise ApiError(404, "Not Found")

    assert requested_speed(Api(), default=10.0) == 10.0
