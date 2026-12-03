from datetime import timedelta

import pytest
from sqlalchemy import select

from app.api import auth as auth_api
from app.auth import SESSION_COOKIE
from app.clock import utcnow
from app.config import settings
from app.models import UserSession
from tests.conftest import PASSWORD


def test_login_sets_httponly_session_cookie(client, make_user):
    make_user("ana@rumbo.ec")

    response = client.post("/api/auth/login", json={"email": "ana@rumbo.ec", "password": PASSWORD})

    assert response.status_code == 200
    assert response.json()["email"] == "ana@rumbo.ec"
    cookie = response.headers["set-cookie"]
    assert cookie.startswith(f"{SESSION_COOKIE}=")
    assert "HttpOnly" in cookie


def test_login_is_case_insensitive_on_email(client, make_user):
    make_user("ana@rumbo.ec")

    response = client.post(
        "/api/auth/login", json={"email": " Ana@Rumbo.ec ", "password": PASSWORD}
    )

    assert response.status_code == 200


def test_wrong_password_and_unknown_email_get_the_same_message(client, make_user):
    make_user("ana@rumbo.ec")

    wrong_password = client.post("/api/auth/login", json={"email": "ana@rumbo.ec", "password": "x"})
    unknown_email = client.post(
        "/api/auth/login", json={"email": "nadie@rumbo.ec", "password": "x"}
    )

    assert wrong_password.status_code == unknown_email.status_code == 401
    assert wrong_password.json() == unknown_email.json()
    assert wrong_password.json()["detail"] == "Correo o contraseña incorrectos"


def test_inactive_user_cannot_log_in(client, make_user):
    make_user("ana@rumbo.ec", active=False)

    response = client.post("/api/auth/login", json={"email": "ana@rumbo.ec", "password": PASSWORD})

    assert response.status_code == 401


def test_me_requires_a_session(client):
    assert client.get("/api/auth/me").status_code == 401


def test_me_returns_the_logged_in_user(client, login):
    login("ana@rumbo.ec")

    response = client.get("/api/auth/me")

    assert response.status_code == 200
    assert response.json()["name"] == "Ana Torres"


def test_logout_invalidates_the_session_on_the_server(client, login, db):
    login("ana@rumbo.ec")
    token = client.cookies.get(SESSION_COOKIE)

    assert client.post("/api/auth/logout").status_code == 204

    assert db.get(UserSession, token) is None
    client.cookies.set(SESSION_COOKIE, token)
    assert client.get("/api/auth/me").status_code == 401


def test_password_is_not_stored_in_plain_text(make_user):
    user = make_user("ana@rumbo.ec")

    assert PASSWORD not in user.password_hash
    assert user.password_hash.startswith("$argon2")


def test_expired_session_is_rejected(client, login, db):
    login("ana@rumbo.ec")
    session = db.get(UserSession, client.cookies.get(SESSION_COOKIE))
    session.expires_at = utcnow() - timedelta(minutes=1)
    db.commit()

    assert client.get("/api/auth/me").status_code == 401


def test_activity_extends_the_session(client, login, db):
    login("ana@rumbo.ec")
    token = client.cookies.get(SESSION_COOKIE)
    session = db.get(UserSession, token)
    session.expires_at = utcnow() + timedelta(minutes=5)
    db.commit()

    assert client.get("/api/auth/me").status_code == 200

    db.refresh(session)
    assert session.expires_at > utcnow() + timedelta(hours=7)


def cookie_attributes(header: str) -> dict[str, str]:
    """Los atributos de un Set-Cookie, con el nombre en minúsculas (el primero es la cookie)."""
    parts = [part.strip() for part in header.split(";")]
    attributes = {}
    for part in parts[1:]:
        name, _, value = part.partition("=")
        attributes[name.lower()] = value
    return attributes


def test_login_returns_the_user(client, make_user):
    user = make_user("ana@rumbo.ec", role="mechanic")

    response = client.post("/api/auth/login", json={"email": "ana@rumbo.ec", "password": PASSWORD})

    assert response.json() == {
        "id": user.id,
        "name": "Ana Torres",
        "email": "ana@rumbo.ec",
        "role": "mechanic",
        "active": True,
    }


def test_login_cookie_attributes(client, make_user):
    make_user("ana@rumbo.ec")

    response = client.post("/api/auth/login", json={"email": "ana@rumbo.ec", "password": PASSWORD})

    attributes = cookie_attributes(response.headers["set-cookie"])
    assert "httponly" in attributes
    assert attributes["path"] == "/"
    # Python escribe «lax» y Hono «Lax»: el navegador los trata igual.
    assert attributes["samesite"].lower() == "lax"
    # Es una cookie de sesión del navegador: el vencimiento lo lleva el servidor.
    assert "secure" not in attributes
    assert "max-age" not in attributes
    assert "expires" not in attributes
    assert "domain" not in attributes


def test_login_cookie_is_secure_when_configured(client, make_user, monkeypatch):
    monkeypatch.setattr(settings, "cookie_secure", True)
    make_user("ana@rumbo.ec")

    response = client.post("/api/auth/login", json={"email": "ana@rumbo.ec", "password": PASSWORD})

    assert "secure" in cookie_attributes(response.headers["set-cookie"])


def test_login_rejects_unknown_emails_with_the_same_message(client):
    response = client.post("/api/auth/login", json={"email": "nadie@rumbo.ec", "password": "x"})

    assert response.status_code == 401
    assert response.json() == {"detail": "Correo o contraseña incorrectos"}


def test_inactive_user_gets_the_same_message(client, make_user):
    make_user("ana@rumbo.ec", active=False)

    response = client.post("/api/auth/login", json={"email": "ana@rumbo.ec", "password": PASSWORD})

    assert response.json() == {"detail": "Correo o contraseña incorrectos"}


@pytest.mark.parametrize(
    ("kwargs", "loc"),
    [
        ({"json": {}}, ["body", "email"]),
        ({"json": {"email": "ana@rumbo.ec"}}, ["body", "password"]),
        ({}, ["body"]),
        # Un formulario no se lee como JSON: un <form> de otro sitio no puede iniciar sesión.
        ({"data": {"email": "ana@rumbo.ec", "password": PASSWORD}}, ["body"]),
    ],
)
def test_login_validates_the_body(client, make_user, kwargs, loc):
    make_user("ana@rumbo.ec")

    response = client.post("/api/auth/login", **kwargs)

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == loc


def test_without_a_session_the_message_says_so(client):
    response = client.get("/api/auth/me")

    assert response.status_code == 401
    assert response.json() == {"detail": "Sesión no válida o expirada"}


@pytest.mark.parametrize("token", ["", "token-que-no-existe"])
def test_an_empty_or_unknown_token_is_not_a_session(client, token):
    client.cookies.set(SESSION_COOKIE, token)

    response = client.get("/api/auth/me")

    assert response.status_code == 401
    assert response.json() == {"detail": "Sesión no válida o expirada"}


def test_a_session_expiring_right_now_is_already_expired(client, login, db, frozen_at):
    moment = frozen_at("2026-03-01T15:00:00Z")
    login("ana@rumbo.ec")
    session = db.get(UserSession, client.cookies.get(SESSION_COOKIE))
    session.expires_at = moment
    db.commit()

    response = client.get("/api/auth/me")

    assert response.status_code == 401
    assert response.json() == {"detail": "Sesión no válida o expirada"}


def test_a_session_expiring_a_moment_later_is_still_valid(client, login, db, frozen_at):
    moment = frozen_at("2026-03-01T15:00:00Z")
    login("ana@rumbo.ec")
    session = db.get(UserSession, client.cookies.get(SESSION_COOKIE))
    session.expires_at = moment + timedelta(milliseconds=1)
    db.commit()

    assert client.get("/api/auth/me").status_code == 200


def test_the_session_lasts_the_configured_hours(client, login, db, frozen_at, monkeypatch):
    monkeypatch.setattr(settings, "session_hours", 2)
    moment = frozen_at("2026-03-01T15:00:00Z")
    login("ana@rumbo.ec")
    session = db.get(UserSession, client.cookies.get(SESSION_COOKIE))

    assert session.expires_at == moment + timedelta(hours=2)

    later = frozen_at("2026-03-01T16:00:00Z")
    assert client.get("/api/auth/me").status_code == 200
    db.refresh(session)
    assert session.expires_at == later + timedelta(hours=2)
    assert session.last_seen_at == later


def test_a_session_past_the_configured_hours_is_rejected(client, login, frozen_at, monkeypatch):
    monkeypatch.setattr(settings, "session_hours", 2)
    frozen_at("2026-03-01T15:00:00Z")
    login("ana@rumbo.ec")

    frozen_at("2026-03-01T17:00:00Z")

    assert client.get("/api/auth/me").status_code == 401


def test_each_login_creates_a_session_and_keeps_the_previous_ones(client, login, db):
    login("ana@rumbo.ec")
    first = client.cookies.get(SESSION_COOKIE)
    client.cookies.clear()

    client.post("/api/auth/login", json={"email": "ana@rumbo.ec", "password": PASSWORD})
    second = client.cookies.get(SESSION_COOKIE)

    assert first != second
    assert len(db.scalars(select(UserSession)).all()) == 2
    for token in (first, second):
        client.cookies.clear()
        client.cookies.set(SESSION_COOKIE, token)
        assert client.get("/api/auth/me").status_code == 200


def test_a_user_deactivated_outside_the_api_loses_their_session(client, login, db):
    user = login("ana@rumbo.ec")
    user.active = False
    db.commit()

    response = client.get("/api/auth/me")

    assert response.status_code == 401
    assert response.json() == {"detail": "Sesión no válida o expirada"}


def test_logout_without_a_cookie_answers_204(client):
    assert client.post("/api/auth/logout").status_code == 204


def test_logout_with_an_unknown_token_answers_204(client, login, db):
    login("ana@rumbo.ec")
    client.cookies.clear()
    client.cookies.set(SESSION_COOKIE, "token-que-no-existe")

    assert client.post("/api/auth/logout").status_code == 204
    # La sesión de verdad sigue viva.
    assert len(db.scalars(select(UserSession)).all()) == 1


def test_logout_clears_the_cookie(client, login):
    login("ana@rumbo.ec")

    response = client.post("/api/auth/logout")

    header = response.headers["set-cookie"]
    assert header.startswith(f"{SESSION_COOKIE}=")
    attributes = cookie_attributes(header)
    assert attributes["max-age"] == "0"
    assert attributes["path"] == "/"


@pytest.mark.xfail(
    strict=True, reason="plan §8.3: el login verifica contra un hash aunque el correo no exista"
)
def test_login_with_an_unknown_email_still_checks_a_password_hash(client, monkeypatch):
    calls = []
    original = auth_api.verify_password

    def spy(password_hash: str, password: str) -> bool:
        calls.append(password)
        return original(password_hash, password)

    monkeypatch.setattr(auth_api, "verify_password", spy)

    response = client.post("/api/auth/login", json={"email": "nadie@rumbo.ec", "password": "x"})

    assert response.status_code == 401
    assert len(calls) == 1


@pytest.mark.xfail(strict=True, reason="plan §8.5: el login borra las sesiones vencidas")
def test_login_deletes_expired_sessions(client, login, db):
    login("ana@rumbo.ec")
    session = db.get(UserSession, client.cookies.get(SESSION_COOKIE))
    session.expires_at = utcnow() - timedelta(minutes=1)
    db.commit()
    client.cookies.clear()

    client.post("/api/auth/login", json={"email": "ana@rumbo.ec", "password": PASSWORD})

    db.expire_all()
    expired = db.scalars(select(UserSession).where(UserSession.expires_at <= utcnow())).all()
    assert expired == []


@pytest.mark.xfail(
    strict=True, reason="plan §8.26: la cookie de borrado lleva los atributos de la de entrada"
)
def test_the_logout_cookie_is_httponly(client, login):
    login("ana@rumbo.ec")

    response = client.post("/api/auth/logout")

    assert "httponly" in cookie_attributes(response.headers["set-cookie"])
