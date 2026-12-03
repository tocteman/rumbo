from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.config import settings
from app.db import UTCDateTime, engine
from app.main import app


@pytest.fixture
def dev_host(monkeypatch):
    # Por omisión el destino sale del nombre de la carpeta del repo: se fija para el test.
    monkeypatch.setattr(settings, "dev_host", "rumbo.localhost")


def test_health_needs_no_session(client):
    response = client.get("/api/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_bare_localhost_redirects_to_the_folder_host(dev_host):
    client = TestClient(app, base_url="http://localhost:8000", follow_redirects=False)

    response = client.get("/api/health")

    assert response.status_code == 307
    assert response.headers["location"] == "http://rumbo.localhost:8000/api/health"


def test_the_redirect_keeps_the_query(dev_host):
    client = TestClient(app, base_url="http://localhost:8000", follow_redirects=False)

    response = client.get("/vehiculos", params={"x": "1", "q": "hino"})

    assert response.status_code == 307
    assert response.headers["location"] == "http://rumbo.localhost:8000/vehiculos?x=1&q=hino"


def test_without_a_port_the_redirect_has_none(dev_host):
    client = TestClient(app, base_url="http://127.0.0.1", follow_redirects=False)

    response = client.get("/vehiculos", params={"x": "1"}, headers={"Host": "127.0.0.1"})

    assert response.status_code == 307
    assert response.headers["location"] == "http://rumbo.localhost/vehiculos?x=1"


def test_every_method_is_redirected(dev_host):
    client = TestClient(app, base_url="http://localhost:8000", follow_redirects=False)

    response = client.post("/api/auth/login", json={})

    assert response.status_code == 307
    assert response.headers["location"] == "http://rumbo.localhost:8000/api/auth/login"


def test_the_gps_is_not_redirected(dev_host):
    client = TestClient(app, base_url="http://localhost:8000", follow_redirects=False)

    response = client.get("/api/telemetry/state", headers={"X-Device-Key": settings.device_key})

    assert response.status_code == 200


def test_the_folder_host_is_not_redirected(dev_host):
    client = TestClient(app, base_url="http://rumbo.localhost:8000", follow_redirects=False)

    assert client.get("/api/health").status_code == 200


def test_foreign_keys_are_enforced():
    with engine.connect() as connection:
        assert connection.execute(text("PRAGMA foreign_keys")).scalar() == 1


def test_naive_datetimes_are_not_stored():
    with pytest.raises(ValueError) as error:
        UTCDateTime().process_bind_param(datetime(2026, 3, 1, 10, 0), engine.dialect)

    assert str(error.value) == "Se esperaba una fecha-hora con zona horaria"


def test_datetimes_are_stored_in_utc_and_read_back_with_zone():
    column = UTCDateTime()
    local = datetime.fromisoformat("2026-03-01T10:00:00-05:00")

    stored = column.process_bind_param(local, engine.dialect)

    assert stored == datetime(2026, 3, 1, 15, 0)
    assert column.process_result_value(stored, engine.dialect) == datetime(
        2026, 3, 1, 15, 0, tzinfo=UTC
    )
