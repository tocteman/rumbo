import pytest
from sqlalchemy import select

from app.auth import SESSION_COOKIE
from app.models import User, UserSession
from tests.conftest import PASSWORD

NEW_USER = {
    "name": "Carla Vintimilla",
    "email": "Carla.Vintimilla@rumbo.ec",
    "role": "mechanic",
    "password": "temporal123",
}


def test_admin_creates_a_user_with_a_temporary_password(client, login):
    login(role="admin")

    response = client.post("/api/users", json=NEW_USER)

    assert response.status_code == 201
    assert response.json()["email"] == "carla.vintimilla@rumbo.ec"
    assert response.json()["role"] == "mechanic"
    login_response = client.post(
        "/api/auth/login", json={"email": "carla.vintimilla@rumbo.ec", "password": "temporal123"}
    )
    assert login_response.status_code == 200


def test_email_must_be_unique(client, login):
    login("admin@rumbo.ec", role="admin")

    response = client.post("/api/users", json={**NEW_USER, "email": "Admin@Rumbo.EC"})

    assert response.status_code == 409
    assert response.json() == {"detail": "Ya existe un usuario con el correo admin@rumbo.ec"}


def test_temporary_password_needs_eight_characters(client, login):
    login(role="admin")

    response = client.post("/api/users", json={**NEW_USER, "password": "corta"})

    assert response.status_code == 422


def test_admin_changes_the_role(client, login, make_user):
    login(role="admin")
    user = make_user("luis@rumbo.ec", role="mechanic")

    response = client.patch(f"/api/users/{user.id}", json={"role": "fleet_manager"})

    assert response.json()["role"] == "fleet_manager"


def test_deactivating_a_user_closes_their_sessions(client, login, make_user, db):
    user = make_user("luis@rumbo.ec", role="mechanic")
    client.post("/api/auth/login", json={"email": "luis@rumbo.ec", "password": PASSWORD})
    luis_token = client.cookies.get(SESSION_COOKIE)
    client.cookies.clear()
    login("admin@rumbo.ec", role="admin")

    response = client.patch(f"/api/users/{user.id}", json={"active": False})

    assert response.json()["active"] is False
    assert db.scalars(select(UserSession).where(UserSession.token == luis_token)).first() is None


def test_admin_cannot_deactivate_themselves(client, login):
    admin = login(role="admin")

    response = client.patch(f"/api/users/{admin.id}", json={"active": False})

    assert response.status_code == 400
    assert response.json() == {"detail": "No puede desactivar su propio usuario"}


def test_only_admins_manage_users(client, login):
    login(role="fleet_manager")

    assert client.get("/api/users").status_code == 403
    assert client.post("/api/users", json=NEW_USER).status_code == 403


def test_the_new_user_comes_back_active(client, login):
    login(role="admin")

    response = client.post("/api/users", json=NEW_USER)

    body = response.json()
    assert body == {
        "id": body["id"],
        "name": "Carla Vintimilla",
        "email": "carla.vintimilla@rumbo.ec",
        "role": "mechanic",
        "active": True,
    }


def test_the_name_is_trimmed_on_create(client, login):
    login(role="admin")

    response = client.post("/api/users", json={**NEW_USER, "name": "  Carla Vintimilla  "})

    assert response.json()["name"] == "Carla Vintimilla"


@pytest.mark.parametrize(
    ("changes", "loc"),
    [
        ({"email": "nope"}, ["body", "email"]),
        ({"email": "carla@rumbo"}, ["body", "email"]),
        ({"role": "boss"}, ["body", "role"]),
        ({"name": ""}, ["body", "name"]),
        ({"name": "x" * 121}, ["body", "name"]),
        ({"password": "corta"}, ["body", "password"]),
        ({"active": False}, ["body", "active"]),
    ],
)
def test_create_validates_each_field(client, login, changes, loc):
    login(role="admin")

    response = client.post("/api/users", json={**NEW_USER, **changes})

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == loc


def test_create_reports_every_missing_field_in_order(client, login):
    login(role="admin")

    response = client.post("/api/users", json={})

    assert response.status_code == 422
    locs = [error["loc"] for error in response.json()["detail"]]
    assert locs == [["body", "name"], ["body", "email"], ["body", "role"], ["body", "password"]]


def test_admin_lists_users_active_first_then_by_name(client, login, make_user):
    admin = login("admin@rumbo.ec", role="admin", name="Mario Admin")
    make_user("zoe@rumbo.ec", name="Zoe Arias", role="mechanic")
    make_user("beto@rumbo.ec", name="Beto Sánchez", active=False)
    make_user("ana@rumbo.ec", name="Ana Torres", role="fleet_manager")

    response = client.get("/api/users")

    assert response.status_code == 200
    assert [u["name"] for u in response.json()] == [
        "Ana Torres",
        "Mario Admin",
        "Zoe Arias",
        "Beto Sánchez",
    ]
    assert response.json()[1] == {
        "id": admin.id,
        "name": "Mario Admin",
        "email": "admin@rumbo.ec",
        "role": "admin",
        "active": True,
    }


def test_admin_renames_a_user(client, login, make_user):
    login("admin@rumbo.ec", role="admin")
    user = make_user("luis@rumbo.ec", name="Luis")

    response = client.patch(f"/api/users/{user.id}", json={"name": "Luis Ordóñez"})

    assert response.status_code == 200
    assert response.json()["name"] == "Luis Ordóñez"


def test_admin_changes_a_password_and_the_user_logs_in_with_it(client, login, make_user):
    login("admin@rumbo.ec", role="admin")
    user = make_user("luis@rumbo.ec")

    response = client.patch(f"/api/users/{user.id}", json={"password": "nuevaclave1"})

    assert response.status_code == 200
    old = client.post("/api/auth/login", json={"email": "luis@rumbo.ec", "password": PASSWORD})
    new = client.post("/api/auth/login", json={"email": "luis@rumbo.ec", "password": "nuevaclave1"})
    assert old.status_code == 401
    assert new.status_code == 200


def test_admin_reactivates_a_user(client, login, make_user):
    login("admin@rumbo.ec", role="admin")
    user = make_user("luis@rumbo.ec", active=False)

    response = client.patch(f"/api/users/{user.id}", json={"active": True})

    assert response.json()["active"] is True
    login_response = client.post(
        "/api/auth/login", json={"email": "luis@rumbo.ec", "password": PASSWORD}
    )
    assert login_response.status_code == 200


def test_an_empty_patch_changes_nothing(client, login, make_user):
    login("admin@rumbo.ec", role="admin")
    user = make_user("luis@rumbo.ec", name="Luis", role="mechanic")

    response = client.patch(f"/api/users/{user.id}", json={})

    assert response.status_code == 200
    assert response.json() == {
        "id": user.id,
        "name": "Luis",
        "email": "luis@rumbo.ec",
        "role": "mechanic",
        "active": True,
    }


def test_admin_can_change_the_role_of_another_admin(client, login, make_user):
    login("admin@rumbo.ec", role="admin")
    other = make_user("otra@rumbo.ec", role="admin")

    response = client.patch(f"/api/users/{other.id}", json={"role": "mechanic"})

    assert response.json()["role"] == "mechanic"


def test_patching_an_unknown_user_is_404(client, login):
    login(role="admin")

    response = client.patch("/api/users/999", json={"name": "Nadie"})

    assert response.status_code == 404
    assert response.json() == {"detail": "Usuario no encontrado"}


def test_the_user_id_must_be_a_number(client, login):
    login(role="admin")

    response = client.patch("/api/users/abc", json={})

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == ["path", "user_id"]


@pytest.mark.parametrize(
    ("changes", "loc"),
    [
        ({"email": "otro@rumbo.ec"}, ["body", "email"]),
        ({"role": "boss"}, ["body", "role"]),
        ({"name": ""}, ["body", "name"]),
        ({"password": "corta"}, ["body", "password"]),
    ],
)
def test_patch_validates_each_field(client, login, make_user, changes, loc):
    login("admin@rumbo.ec", role="admin")
    user = make_user("luis@rumbo.ec")

    response = client.patch(f"/api/users/{user.id}", json=changes)

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == loc


def test_mechanics_cannot_manage_users(client, login, make_user):
    login(role="mechanic")
    other = make_user("luis@rumbo.ec")

    for response in (
        client.get("/api/users"),
        client.post("/api/users", json=NEW_USER),
        client.patch(f"/api/users/{other.id}", json={"name": "Luis"}),
    ):
        assert response.status_code == 403
        assert response.json() == {"detail": "No tiene permiso para esta acción"}


def test_users_require_a_session(client):
    for response in (
        client.get("/api/users"),
        client.post("/api/users", json={}),
        client.patch("/api/users/1", json={"name": ""}),
    ):
        assert response.status_code == 401
        assert response.json() == {"detail": "Sesión no válida o expirada"}


def test_the_role_check_comes_before_validation(client, login):
    login(role="fleet_manager")

    response = client.post("/api/users", json={"name": ""})

    assert response.status_code == 403


@pytest.mark.xfail(
    strict=True, reason="plan §8.4: un admin no puede quitarse su propio rol de administrador"
)
@pytest.mark.parametrize("another_admin", [False, True])
def test_an_admin_cannot_remove_their_own_admin_role(client, login, make_user, db, another_admin):
    admin = login("admin@rumbo.ec", role="admin")
    if another_admin:
        make_user("otra@rumbo.ec", role="admin")

    response = client.patch(f"/api/users/{admin.id}", json={"role": "fleet_manager"})

    assert response.status_code == 400
    assert response.json() == {"detail": "No puede quitar su propio rol de administrador"}
    db.expire_all()
    assert db.get(User, admin.id).role == "admin"


@pytest.mark.xfail(strict=True, reason="plan §8.9: null en un campo del PATCH da 422")
@pytest.mark.parametrize("field", ["name", "role", "active", "password"])
def test_null_in_a_user_patch_is_rejected(client, login, make_user, field):
    login("admin@rumbo.ec", role="admin")
    user = make_user("luis@rumbo.ec")

    response = client.patch(f"/api/users/{user.id}", json={field: None})

    assert response.status_code == 422
    error = response.json()["detail"][0]
    assert error["loc"] == ["body", field]
    assert error["msg"].removeprefix("Value error, ") == f"{field} no puede ser nulo"


@pytest.mark.xfail(strict=True, reason="plan §8.11: un nombre de solo espacios da 422")
def test_a_blank_name_is_rejected_on_create(client, login):
    login(role="admin")

    response = client.post("/api/users", json={**NEW_USER, "name": "   "})

    assert response.status_code == 422
    error = response.json()["detail"][0]
    assert error["loc"] == ["body", "name"]
    assert error["msg"].removeprefix("Value error, ") == "name no puede estar vacío"


@pytest.mark.xfail(strict=True, reason="plan §8.11: un nombre de solo espacios da 422")
def test_a_blank_name_is_rejected_on_patch(client, login, make_user):
    login("admin@rumbo.ec", role="admin")
    user = make_user("luis@rumbo.ec")

    response = client.patch(f"/api/users/{user.id}", json={"name": "   "})

    assert response.status_code == 422
    error = response.json()["detail"][0]
    assert error["loc"] == ["body", "name"]
    assert error["msg"].removeprefix("Value error, ") == "name no puede estar vacío"


@pytest.mark.xfail(strict=True, reason="plan §8.11: el PATCH quita los espacios de los extremos")
def test_the_name_is_trimmed_on_patch(client, login, make_user):
    login("admin@rumbo.ec", role="admin")
    user = make_user("luis@rumbo.ec")

    response = client.patch(f"/api/users/{user.id}", json={"name": "  Luis Ordóñez  "})

    assert response.json()["name"] == "Luis Ordóñez"


@pytest.mark.xfail(strict=True, reason="plan §8.12: los booleanos solo aceptan true y false")
@pytest.mark.parametrize("value", ["yes", "0"])
def test_active_only_accepts_true_or_false(client, login, make_user, value):
    login("admin@rumbo.ec", role="admin")
    user = make_user("luis@rumbo.ec")

    response = client.patch(f"/api/users/{user.id}", json={"active": value})

    assert response.status_code == 422
    error = response.json()["detail"][0]
    assert error["loc"] == ["body", "active"]
    assert error["msg"].removeprefix("Value error, ") == "active debe ser true o false"
