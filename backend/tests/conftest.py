import os
import tempfile
from pathlib import Path

# La base de pruebas se fija antes de importar la app: el engine se crea al importar.
_tmpdir = tempfile.mkdtemp(prefix="rumbo-tests-")
os.environ["RUMBO_DATABASE_PATH"] = str(Path(_tmpdir) / "test.db")

import pytest  # noqa: E402
from argon2 import PasswordHasher  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

import app.models  # noqa: E402, F401
from app import auth as auth_module  # noqa: E402
from app.auth import hash_password  # noqa: E402
from app.db import Base, SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.models import User  # noqa: E402

PASSWORD = "secreto123"

# Argon2 con parámetros de producción tarda ~0,5 s por hash: en los tests no hace falta.
auth_module._hasher = PasswordHasher(time_cost=1, memory_cost=1024, parallelism=1)


@pytest.fixture
def frozen_at():
    """Congela el reloj en un instante UTC, por ejemplo "2026-03-01T02:30:00Z".

    Con un destino en ZoneInfo, time-machine también cambia la zona del proceso (TZ y
    time.tzset): date.today() da la fecha UTC, como en un servidor en UTC.
    """
    from datetime import datetime
    from zoneinfo import ZoneInfo

    import time_machine

    travellers = []

    def _frozen_at(iso_utc: str) -> datetime:
        moment = datetime.fromisoformat(iso_utc.replace("Z", "+00:00"))
        moment = moment.astimezone(ZoneInfo("UTC"))
        traveller = time_machine.travel(moment, tick=False)
        traveller.start()
        travellers.append(traveller)
        return moment

    yield _frozen_at
    for traveller in reversed(travellers):
        traveller.stop()


@pytest.fixture(autouse=True)
def fresh_db():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    yield


@pytest.fixture
def db() -> Session:
    with SessionLocal() as session:
        yield session


@pytest.fixture
def client() -> TestClient:
    return TestClient(app)


@pytest.fixture
def make_user(db: Session):
    def _make_user(email: str = "ana@rumbo.ec", **kwargs) -> User:
        user = User(
            name=kwargs.pop("name", "Ana Torres"),
            email=email,
            password_hash=hash_password(PASSWORD),
            **kwargs,
        )
        db.add(user)
        db.commit()
        return user

    return _make_user


@pytest.fixture
def login(client: TestClient, make_user):
    """Crea un usuario y deja al cliente con su sesión iniciada."""

    def _login(email: str = "ana@rumbo.ec", **kwargs) -> User:
        user = make_user(email, **kwargs)
        response = client.post("/api/auth/login", json={"email": email, "password": PASSWORD})
        assert response.status_code == 200
        return user

    return _login


@pytest.fixture
def on_duty(db: Session):
    """Un camión activo en Cuenca con su conductor asignado desde hace un mes."""
    from datetime import date, timedelta

    from app.clock import local_today
    from app.models import Assignment, Driver, Vehicle

    def _on_duty(plate: str = "ABC-1234", cedula: str = "0103456786", base: str = "Cuenca"):
        vehicle = Vehicle(
            plate=plate,
            make="Hino",
            model="Serie 500 GH",
            year=2021,
            type="heavy_truck",
            base=base,
            odometer_km=120_000,
            status="active",
        )
        driver = Driver(
            first_name="Marco",
            last_name="Pesántez",
            cedula=cedula,
            license_type="E",
            license_expires_on=date(2030, 1, 1),
            base=base,
        )
        db.add_all([vehicle, driver])
        db.flush()
        db.add(
            Assignment(
                driver=driver, vehicle=vehicle, starts_on=local_today() - timedelta(days=30)
            )
        )
        db.commit()
        return vehicle, driver

    return _on_duty
