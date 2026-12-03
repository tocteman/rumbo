import asyncio
import threading
from datetime import datetime, timedelta

import pytest

from app.clock import utcnow
from app.config import settings
from app.models import Trip
from app.services.broadcast import Broadcaster, sse

KEY = {"X-Device-Key": settings.device_key}


def test_the_live_view_needs_a_session(client):
    assert client.get("/api/live").status_code == 401
    assert client.get("/api/live/stream").status_code == 401


def test_the_snapshot_has_the_map_the_trips_and_the_log(client, login, on_duty):
    login()
    vehicle, _ = on_duty()
    trip = client.post(
        "/api/telemetry/departures",
        json={"vehicle_id": vehicle.id, "destination": "Guayaquil"},
        headers=KEY,
    ).json()
    client.post(
        "/api/telemetry/positions",
        json={"trip_id": trip["id"], "lat": -2.79, "lon": -79.43, "km": 69, "speed_kmh": 41},
        headers=KEY,
    )
    client.post(
        "/api/telemetry/events",
        json={
            "trip_id": trip["id"],
            "kind": "incident",
            "place": "Molleturo",
            "detail": "Neblina densa",
            "delay_minutes": 15,
        },
        headers=KEY,
    )

    live = client.get("/api/live").json()

    assert {r["origin"] for r in live["roads"]} >= {"Cuenca", "Guayaquil"}
    assert "Paute" in {c["name"] for c in live["cities"]}
    [shown] = live["trips"]
    assert shown["plate"] == "ABC-1234"
    assert (shown["km_done"], shown["km_total"], shown["near"]) == (69, 195, "Molleturo")
    assert shown["speed_kmh"] == 41
    assert shown["incidents"][0]["detail"] == "Neblina densa"
    assert shown["eta"] > live["server_time"]
    assert [e["kind"] for e in live["events"]] == ["incident", "departed"]
    assert live["events"][1]["message"] == "ABC-1234 salió de Cuenca hacia Guayaquil"


def test_a_trip_without_positions_is_placed_by_elapsed_time(client, db, login, on_duty):
    login()
    vehicle, _ = on_duty()
    trip = client.post(
        "/api/telemetry/departures",
        json={"vehicle_id": vehicle.id, "destination": "Guayaquil"},
        headers=KEY,
    ).json()
    model = db.get(Trip, trip["id"])
    model.departed_at = utcnow() - timedelta(hours=2)
    db.commit()

    [shown] = client.get("/api/live").json()["trips"]

    # Cuenca–Guayaquil: 195 km en 4 h, a mitad de camino tras 2 h.
    assert 95 <= shown["km_done"] <= 100
    assert shown["lat"] is not None and shown["last_seen_at"] is None


def test_the_broadcaster_delivers_messages_published_from_another_thread():
    broadcaster = Broadcaster()

    async def scenario():
        async with broadcaster.subscribe() as queue:
            assert broadcaster.subscribers == 1
            thread = threading.Thread(target=broadcaster.publish, args=("closed", {"id": 7}))
            thread.start()
            thread.join()
            message = await asyncio.wait_for(queue.get(), timeout=1)
        assert broadcaster.subscribers == 0
        return message

    assert asyncio.run(scenario()) == 'event: closed\ndata: {"id": 7}\n\n'


def test_publishing_without_subscribers_does_nothing():
    Broadcaster().publish("trip", {"id": 1})


def test_sse_messages_are_json_with_dates():
    message = sse("event", {"at": utcnow().replace(microsecond=0), "place": "Girón"})

    assert message.startswith("event: event\ndata: {")
    assert '"place": "Girón"' in message
    assert message.endswith("\n\n")


def test_the_stream_opens_as_server_sent_events(client, login):
    login()

    with client.stream("GET", "/api/live/stream") as response:
        assert response.status_code == 200
        assert response.headers["content-type"].startswith("text/event-stream")
        assert response.headers["cache-control"] == "no-cache"
        assert "retry: 3000" in next(response.iter_text())


# --- Fase 0: lo que hace hoy «En vivo», antes del port. ---


def has_zone(text: str) -> bool:
    # Solo que la fecha-hora traiga zona: el formato exacto cambia en Node (plan §5).
    return datetime.fromisoformat(text.replace("Z", "+00:00")).tzinfo is not None


def depart(client, vehicle_id: int, destination: str = "Guayaquil") -> dict:
    return client.post(
        "/api/telemetry/departures",
        json={"vehicle_id": vehicle_id, "destination": destination},
        headers=KEY,
    ).json()


def test_the_live_view_without_a_session_says_so(client):
    for path in ("/api/live", "/api/live/stream"):
        assert client.get(path).json() == {"detail": "Sesión no válida o expirada"}


def test_the_stream_starts_with_retry_and_a_comment(client, login):
    login(role="mechanic")

    with client.stream("GET", "/api/live/stream") as response:
        assert response.headers["x-accel-buffering"] == "no"
        assert next(response.iter_text()) == "retry: 3000\n: conectado\n\n"


def test_the_snapshot_has_every_road_once_as_declared(client, login):
    login()

    live = client.get("/api/live").json()

    assert has_zone(live["server_time"])
    assert [(r["origin"], r["destination"], r["km"]) for r in live["roads"]] == [
        ("Cuenca", "Guayaquil", 195),
        ("Cuenca", "Machala", 185),
        ("Cuenca", "Loja", 205),
        ("Cuenca", "Azogues", 33),
        ("Cuenca", "Paute", 42),
        ("Cuenca", "Gualaceo", 36),
        ("Guayaquil", "Machala", 185),
    ]
    azogues = live["roads"][3]["points"]
    assert azogues == [
        {"name": "Cuenca", "lat": -2.897, "lon": -79.004, "km": 0.0},
        {"name": "Challuabamba", "lat": azogues[1]["lat"], "lon": azogues[1]["lon"], "km": 11.2},
        {"name": "El Descanso", "lat": azogues[2]["lat"], "lon": azogues[2]["lon"], "km": 20.7},
        {"name": "Azogues", "lat": -2.74, "lon": -78.847, "km": 33.0},
    ]
    assert live["cities"] == [
        {"name": "Azogues", "lat": -2.74, "lon": -78.847},
        {"name": "Cuenca", "lat": -2.897, "lon": -79.004},
        {"name": "Gualaceo", "lat": -2.892, "lon": -78.778},
        {"name": "Guayaquil", "lat": -2.189, "lon": -79.889},
        {"name": "Loja", "lat": -3.993, "lon": -79.204},
        {"name": "Machala", "lat": -3.258, "lon": -79.955},
        {"name": "Paute", "lat": -2.777, "lon": -78.759},
    ]
    assert (live["trips"], live["events"]) == ([], [])


def test_a_trip_without_a_road_is_shown_where_it_left(client, db, login, on_duty):
    # Hoy el alta manual acepta Loja→Machala (§8.19 lo prohíbe en Node); un viaje así,
    # ya guardado, se sigue mostrando: sin carretera, en su origen.
    login()
    vehicle, driver = on_duty()
    db.add(
        Trip(
            vehicle_id=vehicle.id,
            driver_id=driver.id,
            origin="Loja",
            destination="Machala",
            departed_at=utcnow() - timedelta(hours=1),
            start_km=120_000,
        )
    )
    db.commit()

    live = client.get("/api/live").json()

    [shown] = live["trips"]
    assert (shown["km_done"], shown["km_total"]) == (0.0, 0)
    assert (shown["lat"], shown["lon"], shown["near"]) == (None, None, "Loja")
    assert shown["eta"] == live["server_time"]


def test_speed_and_km_are_rounded_half_to_even(client, login, on_duty):
    login()
    vehicle, _ = on_duty()
    trip = depart(client, vehicle.id)
    client.post(
        "/api/telemetry/positions",
        json={"trip_id": trip["id"], "lat": -2.8, "lon": -79.2, "km": 40.25, "speed_kmh": 40.5},
        headers=KEY,
    )

    [shown] = client.get("/api/live").json()["trips"]

    assert (shown["speed_kmh"], shown["km_done"]) == (40, 40.2)
    assert has_zone(shown["last_seen_at"])


def test_trips_are_shown_by_arrival_time(client, db, login, on_duty):
    login()
    far, _ = on_duty()
    near, _ = on_duty(plate="XYZ-9876", cedula="0102030405")
    loja = depart(client, far.id, "Loja")
    azogues = depart(client, near.id, "Azogues")

    trips = client.get("/api/live").json()["trips"]

    assert [t["id"] for t in trips] == [azogues["id"], loja["id"]]
    assert trips[0]["eta"] < trips[1]["eta"]


def test_the_log_keeps_the_last_forty_events_newest_first(client, db, login, on_duty):
    from app.models import TripEvent

    login()
    vehicle, _ = on_duty()
    trip = depart(client, vehicle.id)
    for i in range(45):
        client.post(
            "/api/telemetry/events",
            json={"trip_id": trip["id"], "kind": "passed", "place": f"Punto {i}"},
            headers=KEY,
        )
    # Mismo instante: manda el id más alto.
    same = utcnow()
    for event in db.query(TripEvent).filter(TripEvent.place.in_(["Punto 43", "Punto 44"])):
        event.occurred_at = same
    db.commit()

    events = client.get("/api/live").json()["events"]

    assert len(events) == 40
    assert [e["place"] for e in events[:3]] == ["Punto 44", "Punto 43", "Punto 42"]
    assert events[-1]["place"] == "Punto 5"


def test_the_log_keeps_events_of_closed_trips(client, login, on_duty):
    login()
    vehicle, _ = on_duty()
    trip = depart(client, vehicle.id, "Azogues")
    client.post("/api/telemetry/arrivals", json={"trip_id": trip["id"]}, headers=KEY)

    live = client.get("/api/live").json()

    assert live["trips"] == []
    assert [e["kind"] for e in live["events"]] == ["arrived", "departed"]


def test_a_full_queue_drops_the_new_messages():
    from app.services.broadcast import QUEUE_SIZE

    broadcaster = Broadcaster()

    async def scenario():
        async with broadcaster.subscribe() as queue:
            for i in range(QUEUE_SIZE + 5):
                broadcaster.publish("trip", {"id": i})
            await asyncio.sleep(0.05)
            return queue.qsize(), queue.get_nowait()

    size, first = asyncio.run(scenario())

    assert QUEUE_SIZE == 200
    assert (size, first) == (200, 'event: trip\ndata: {"id": 0}\n\n')


def test_sse_refuses_what_is_not_json():
    with pytest.raises(TypeError) as error:
        sse("trip", {"x": object()})

    assert str(error.value) == "No se puede convertir object a JSON"
