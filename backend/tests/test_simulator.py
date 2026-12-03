import argparse
import random
from datetime import UTC, datetime, timedelta

import pytest

from app import simulator as simulator_module
from app.config import settings
from app.models import Trip, TripEvent, TripPosition
from app.services import roads
from app.simulator import ApiDown, ApiError, Idle, Simulator, main, run

KEY = {"X-Device-Key": settings.device_key}


class InProcessApi:
    """La API de verdad, sin red: el simulador le habla con el cliente de pruebas."""

    def __init__(self, client) -> None:
        self.client = client

    def call(self, method: str, path: str, payload: dict | None = None):
        response = self.client.request(method, f"/api/telemetry{path}", json=payload, headers=KEY)
        if response.status_code >= 400:
            raise ApiError(response.status_code, response.json().get("detail", ""))
        return response.json() if response.content else None


@pytest.fixture
def simulator(client):
    def _simulator(speed: float = 60, seed: int = 1) -> Simulator:
        sim = Simulator(api=InProcessApi(client), speed=speed, rng=random.Random(seed))
        sim.refresh()
        return sim

    return _simulator


def test_segment_speeds_add_up_to_the_road_time(simulator):
    sim = simulator()
    for road in roads.roads():
        speeds = sim.segment_speeds(road)
        hours = sum(
            (b.km - a.km) / s for a, b, s in zip(road.points, road.points[1:], speeds, strict=False)
        )
        assert hours == pytest.approx(road.hours)
        assert len(speeds) == len(road.points) - 1


def test_a_truck_departs_drives_the_road_and_arrives(simulator, db, on_duty):
    vehicle, _ = on_duty()
    sim = simulator()
    sim.next_target = 1
    assert vehicle.id in sim.idle

    while not sim.runs:
        sim.maybe_depart(seconds=600)
    [run] = sim.runs.values()
    trip_id = run.trip_id

    for _ in range(400):
        if trip_id not in sim.runs:
            break
        sim.runs[trip_id].incident = None  # sin incidentes: que llegue en la prueba
        sim.advance(sim.runs[trip_id], seconds=120)

    trip = db.get(Trip, trip_id)
    db.refresh(trip)
    assert trip.arrived_at is not None
    kinds = [e.kind for e in db.query(TripEvent).filter_by(trip_id=trip_id)]
    assert kinds[0] == "departed" and kinds[-1] == "arrived"
    passed = len(run.road.points) - 2
    assert kinds.count("passed") == passed
    assert db.query(TripPosition).filter_by(trip_id=trip_id).count() > 3
    assert sim.idle[vehicle.id].city == run.road.destination


def test_a_seeded_trip_without_positions_is_resumed_mid_road(client, db, on_duty, simulator):
    vehicle, _ = on_duty()
    trip = client.post(
        "/api/telemetry/departures",
        json={"vehicle_id": vehicle.id, "destination": "Guayaquil"},
        headers=KEY,
    ).json()
    model = db.get(Trip, trip["id"])
    model.departed_at -= timedelta(hours=2)
    db.commit()

    sim = simulator()

    run = sim.runs[trip["id"]]
    assert 95 <= run.km <= 100
    assert run.base == "Cuenca"


def test_incidents_happen_and_clear(simulator, db, on_duty, client):
    vehicle, _ = on_duty()
    client.post(
        "/api/telemetry/departures",
        json={"vehicle_id": vehicle.id, "destination": "Loja"},
        headers=KEY,
    )
    sim = simulator(seed=4)
    [run] = sim.runs.values()

    for _ in range(2000):
        sim.roll_incident(run, run.km, run.km + 50)
        if run.incident:
            break
    assert run.incident is not None
    sim.advance(run, seconds=2 * 3600)  # pasan dos horas simuladas: el incidente se despeja

    incident = db.query(TripEvent).filter_by(kind="incident").first()
    db.refresh(incident)
    assert incident.cleared_at is not None
    assert db.query(TripEvent).filter_by(kind="incident_cleared").count() == 1


def test_away_from_base_a_truck_mostly_heads_home(simulator, on_duty):
    on_duty()
    sim = simulator(seed=9)
    vehicle = next(iter(sim.idle.values()))
    vehicle.city = "Loja"

    picks = [sim.pick_destination(vehicle) for _ in range(50)]

    assert picks.count("Cuenca") == 50  # de Loja solo hay carretera a Cuenca
    vehicle.city = "Machala"
    picks = [sim.pick_destination(vehicle) for _ in range(200)]
    assert picks.count("Cuenca") > 150


def test_no_departures_at_night_in_real_time(simulator, on_duty):
    on_duty()
    sim = simulator(speed=1)
    sim.clock = lambda: datetime(2026, 12, 1, 5, 0, tzinfo=UTC)  # 00:00 en Ecuador

    assert not sim.in_service_hours()
    sim.speed = 30
    assert sim.in_service_hours()


# --- Fase 0: el bucle, la línea de comandos y las decisiones del simulador. ---

NOW = datetime(2026, 12, 4, 15, 0, tzinfo=UTC)  # 10:00 en Ecuador


class FakeApi:
    """Una API de mentira que responde lo justo y anota cada llamada."""

    def __init__(self, state: dict | None = None, speed: int | None = None) -> None:
        self.state = state or {"trips": [], "vehicles": []}
        self.speed = speed
        self.calls: list[tuple[str, dict | None]] = []
        self.down = 0  # cuántas veces /state responde que la API no está
        self.refuse: dict[str, ApiError] = {}
        self.next_id = 100

    def call(self, method: str, path: str, payload: dict | None = None):
        self.calls.append((path, payload))
        if path in self.refuse:
            raise self.refuse[path]
        if path == "/state":
            if self.down:
                self.down -= 1
                raise ApiDown("sin conexión")
            return self.state
        if path == "/simulation":
            return {"speed": self.speed}
        if path == "/departures":
            vehicle = payload["vehicle_id"]
            self.next_id += 1
            return {
                "id": self.next_id,
                "plate": f"PLA-{vehicle:04d}",
                "vehicle_id": vehicle,
                "vehicle_type": "van",
                "origin": next(v["city"] for v in self.state["vehicles"] if v["id"] == vehicle),
                "destination": payload["destination"],
                "cargo": "Electrodomésticos, línea blanca",
                "weight_kg": 1750,
            }
        if path == "/events":
            self.next_id += 1
            return {"id": self.next_id}
        return None


def idle(vehicle_id: int = 1, city: str = "Cuenca", base: str = "Cuenca") -> dict:
    return {
        "id": vehicle_id,
        "plate": f"PLA-{vehicle_id:04d}",
        "type": "van",
        "base": base,
        "city": city,
        "has_driver": True,
        "last_arrived_at": None,
    }


def open_trip(trip_id: int = 1, km=None, incidents=(), destination: str = "Loja") -> dict:
    return {
        "id": trip_id,
        "vehicle_id": 50 + trip_id,
        "plate": f"VIA-{trip_id:04d}",
        "vehicle_type": "heavy_truck",
        "base": "Cuenca",
        "origin": "Cuenca",
        "destination": destination,
        "departed_at": (NOW - timedelta(hours=2)).isoformat(),
        "km": km,
        "incidents": list(incidents),
    }


def offline(api: FakeApi, seed: int = 1, speed: float = 60) -> Simulator:
    return Simulator(api=api, speed=speed, rng=random.Random(seed), clock=lambda: NOW)


def test_the_speed_must_be_positive(capsys):
    with pytest.raises(SystemExit) as stop:
        main(["--speed", "0"])

    assert stop.value.code == 2
    assert "--speed tiene que ser mayor que cero" in capsys.readouterr().err


def test_the_command_line_defaults(monkeypatch):
    seen = []
    monkeypatch.delenv("RUMBO_DEVICE_KEY", raising=False)
    monkeypatch.setattr(simulator_module.signal, "signal", lambda *args: None)
    monkeypatch.setattr(simulator_module, "run", seen.append)

    main([])

    [args] = seen
    assert (args.url, args.key, args.speed, args.tick, args.seed) == (
        "http://127.0.0.1:8000",
        "rumbo-dev-gps",
        1.0,
        2.0,
        2026,
    )


def test_ctrl_c_and_sigterm_stop_it_cleanly(monkeypatch, capsys):
    import signal

    handlers = {}
    monkeypatch.setattr(
        simulator_module.signal, "signal", lambda sig, handler: handlers.update({sig: handler})
    )

    def interrupted(args):
        raise KeyboardInterrupt

    monkeypatch.setattr(simulator_module, "run", interrupted)

    with pytest.raises(SystemExit) as stop:
        main(["--speed", "30"])

    assert stop.value.code == 0
    assert capsys.readouterr().out == "\nSimulador detenido.\n"
    with pytest.raises(KeyboardInterrupt):
        handlers[signal.SIGTERM]()


def run_loop(monkeypatch, api: FakeApi, sleeps_before_stop: int, speed: float = 30):
    """Corre el bucle con un reloj de mentira hasta el sleep número sleeps_before_stop."""
    clock = [1000.0]
    sleeps: list[float] = []

    def sleep(seconds):
        sleeps.append(seconds)
        if len(sleeps) >= sleeps_before_stop:
            raise KeyboardInterrupt
        clock[0] += seconds

    monkeypatch.setattr(simulator_module, "Api", lambda url, key: api)
    monkeypatch.setattr(simulator_module.time, "monotonic", lambda: clock[0])
    monkeypatch.setattr(simulator_module.time, "sleep", sleep)
    args = argparse.Namespace(url="http://api", key="k", speed=speed, tick=200.0, seed=1)
    with pytest.raises(KeyboardInterrupt):
        run(args)
    return sleeps


def test_the_loop_backs_off_while_the_api_is_down(monkeypatch, capsys):
    api = FakeApi()
    api.down = 7

    sleeps = run_loop(monkeypatch, api, sleeps_before_stop=8)

    assert sleeps == [1, 2, 4, 8, 16, 30, 30, 200]
    out = capsys.readouterr().out.splitlines()
    assert out[0] == "Simulador del GPS de Rumbo → http://api a 30×. Ctrl-C para detener."
    assert out[1] == "La API no responde (sin conexión); reintento en 1 s"
    assert out[6] == "La API no responde (sin conexión); reintento en 30 s"
    assert out[8].endswith("  0 viajes en ruta, 0 vehículos libres")


def test_the_loop_reloads_the_state_every_five_minutes(monkeypatch, capsys):
    api = FakeApi(speed=60)

    # Ticks de 200 s: la recarga toca en la tercera vuelta (400 s > 300 s). Ahí la API
    # se cae, y el reintento empieza otra vez en 1 s porque hubo ticks buenos.
    def down_on_second_load(method, path, payload=None, original=api.call):
        if path == "/state" and [p for p, _ in api.calls].count("/state") == 1:
            api.down = 1
        return original(method, path, payload)

    api.call = down_on_second_load
    sleeps = run_loop(monkeypatch, api, sleeps_before_stop=4)

    assert sleeps == [200, 200, 1, 200]
    paths = [p for p, _ in api.calls]
    assert paths.count("/state") == 3
    out = capsys.readouterr().out.splitlines()
    assert out[2].endswith("  Velocidad: 60×")
    assert out[3] == "La API no responde (sin conexión); reintento en 1 s"


def test_loading_resumes_trips_and_their_incidents():
    api = FakeApi(
        state={
            "trips": [
                open_trip(
                    1,
                    incidents=[
                        {"id": 7, "detail": "Neblina densa", "delay_minutes": 20},
                        {"id": 8, "detail": "Control policial", "delay_minutes": None},
                    ],
                ),
                open_trip(2, km=12.5, destination="Azogues"),
                # Sin carretera: el simulador no lo mueve.
                {**open_trip(3), "origin": "Loja", "destination": "Machala"},
            ],
            "vehicles": [],
        }
    )
    sim = offline(api, seed=5)

    sim.refresh()

    assert set(sim.runs) == {1, 2}
    first = sim.runs[1]
    assert first.km == pytest.approx(min(2 * 205 / 4.5, 205 * 0.9))
    # Con varios incidentes abiertos, sigue el último; sin demora, una al azar de 5 a 15.
    expected = random.Random(5).randint(5, 15) * 60.0
    assert (first.incident.id, first.incident.detail) == (8, "Control policial")
    assert (first.incident.left, first.incident.pace) == (expected, 0.0)
    assert sim.runs[2].km == 12.5

    api.state = {"trips": [open_trip(2, km=20, destination="Azogues")], "vehicles": []}
    sim.refresh()
    assert set(sim.runs) == {2}
    assert sim.runs[2].km == 12.5  # uno que ya llevaba sigue con lo suyo


def test_loading_sets_the_rest_of_idle_vehicles():
    recent = {**idle(1), "last_arrived_at": (NOW - timedelta(minutes=30)).isoformat()}
    rested = {**idle(2), "last_arrived_at": (NOW - timedelta(hours=2)).isoformat()}
    api = FakeApi(state={"trips": [], "vehicles": [recent, rested, idle(3)]})
    sim = offline(api)

    sim.refresh()

    assert [sim.idle[i].rest for i in (1, 2, 3)] == [1800.0, 0.0, 0.0]
    sim.idle[3].rest = 999.0
    sim.refresh()
    assert sim.idle[3].rest == 999.0  # uno que ya conocía conserva su descanso


def test_at_its_base_a_truck_picks_by_the_route_weights():
    class Recording(random.Random):
        def choices(self, population, weights=None, **kwargs):
            self.seen = (list(population), list(weights))
            return [population[0]]

    sim = Simulator(api=None, speed=1, rng=Recording(1), clock=lambda: NOW)

    sim.pick_destination(Idle(1, "PLA", "van", "Cuenca", "Cuenca", True, 0))
    assert sim.rng.seen == (
        ["Guayaquil", "Machala", "Loja", "Azogues", "Paute", "Gualaceo"],
        [4, 2, 2, 3, 2, 2],
    )
    sim.pick_destination(Idle(1, "PLA", "van", "Guayaquil", "Guayaquil", True, 0))
    assert sim.rng.seen == (["Cuenca", "Machala"], [3, 4])


def test_a_departure_sets_the_next_target_and_says_so(capsys):
    api = FakeApi(state={"trips": [], "vehicles": [idle(1)]})
    sim = offline(api)
    sim.refresh()

    while not sim.runs:
        sim.maybe_depart(seconds=600)

    assert 6 <= sim.next_target <= 9
    [run_] = sim.runs.values()
    assert (run_.km, run_.base) == (0.0, "Cuenca")
    destination = run_.road.destination
    assert capsys.readouterr().out.endswith(
        f"  PLA-0001 salió de Cuenca hacia {destination}"
        " con electrodomésticos. línea blanca (1.750 kg)\n"
    )


def test_a_refused_departure_rests_the_truck_an_hour(capsys):
    api = FakeApi(state={"trips": [], "vehicles": [idle(1)]})
    api.refuse["/departures"] = ApiError(409, "El vehículo PLA-0001 ya está en un viaje")
    sim = offline(api)
    sim.refresh()

    while sim.idle[1].rest <= 0:
        sim.maybe_depart(seconds=600)

    assert sim.idle[1].rest == 3600.0
    assert capsys.readouterr().out.endswith(
        "  PLA-0001 no sale: El vehículo PLA-0001 ya está en un viaje\n"
    )


def test_a_refused_tick_drops_the_trip_until_the_next_load(capsys):
    api = FakeApi(state={"trips": [open_trip(1, km=10)], "vehicles": []})
    api.refuse["/positions"] = ApiError(409, "El viaje ya está cerrado")
    sim = offline(api, speed=1)
    sim.clock = lambda: datetime(2026, 12, 4, 5, 0, tzinfo=UTC)  # de noche: nadie sale
    sim.refresh()
    sim.runs[1].incident = None

    sim.tick(1)

    assert sim.runs == {}
    assert capsys.readouterr().out.endswith("  VIA-0001: El viaje ya está cerrado\n")


def test_the_same_seed_makes_the_same_decisions():
    def calls(seed: int) -> list:
        api = FakeApi(
            state={
                "trips": [open_trip(1, km=0), open_trip(2, km=0, destination="Guayaquil")],
                "vehicles": [idle(10), idle(11), {**idle(12), "city": "Loja"}],
            }
        )
        sim = offline(api, seed=seed)
        sim.refresh()
        for _ in range(60):
            sim.tick(120)
        return api.calls

    assert calls(3) == calls(3)
    assert calls(3) != calls(4)
