import pytest

from app.services.cedula import is_valid_cedula


@pytest.mark.parametrize("cedula", ["0103456786", "0908765431", "0301122339", "1712345675"])
def test_valid_cedulas(cedula):
    assert is_valid_cedula(cedula)


@pytest.mark.parametrize(
    ("cedula", "reason"),
    [
        ("0103456787", "dígito verificador incorrecto"),
        ("010345678", "nueve dígitos"),
        ("01034567860", "once dígitos"),
        ("01034A6786", "letras"),
        ("2503456786", "provincia 25 no existe"),
        ("0003456786", "provincia 00 no existe"),
        ("0163456786", "tercer dígito mayor que 5"),
    ],
)
def test_invalid_cedulas(cedula, reason):
    assert not is_valid_cedula(cedula), reason


def test_province_30_is_valid_for_ecuadorians_abroad():
    from app.services.cedula import check_digit

    assert is_valid_cedula("301234567" + str(check_digit("301234567")))


def test_check_digit_examples():
    from app.services.cedula import check_digit

    assert check_digit("010345678") == 6
    assert check_digit("090876543") == 1


def test_surrounding_spaces_are_not_part_of_the_cedula():
    # La API quita los espacios antes de validar; la función no.
    assert not is_valid_cedula(" 0103456786")


# 0103456786 escrita con dígitos arábigo-índicos.
ARABIC_INDIC = "٠١٠٣٤٥٦٧٨٦"


@pytest.mark.xfail(strict=True, reason="plan §8.13: la cédula solo acepta los dígitos 0-9")
@pytest.mark.parametrize("cedula", [ARABIC_INDIC, "²103456786"])
def test_only_ascii_digits_are_valid(cedula):
    assert not is_valid_cedula(cedula)


@pytest.mark.xfail(strict=True, reason="plan §8.13: la cédula solo acepta los dígitos 0-9")
def test_the_api_rejects_a_cedula_in_arabic_indic_digits(client, login):
    login(role="fleet_manager")

    response = client.post(
        "/api/drivers",
        json={
            "first_name": "Marco",
            "last_name": "Pesántez",
            "cedula": ARABIC_INDIC,
            "license_type": "E",
            "license_expires_on": "2029-05-31",
            "base": "Cuenca",
        },
    )

    assert response.status_code == 422
    error = response.json()["detail"][0]
    assert error["loc"] == ["body", "cedula"]
    assert error["msg"].removeprefix("Value error, ") == "Cédula inválida"
