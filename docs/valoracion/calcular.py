# Esquema de valoración de escritorio para la flota demo de Rumbo (diciembre 2026).
# Reutiliza el enfoque y los comparables del libro Valuacion_Flota_Ecuador_Dic2026.xlsx:
# valor = ancla * factor_config * factor_año * factor_km * factor_estado *
#         factor_km_extremo * 0,95 (descuento de precio anunciado a transacción).
# Es un script de análisis, no código de la aplicación.

import csv
import json
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DB = ROOT / "server" / "rumbo.db"
DATA_TS = ROOT / "server" / "src" / "data" / "fleet-valuations.ts"
CSV_OUT = ROOT / "docs" / "valoracion" / "valuacion_flota_rumbo.csv"
SOURCE = "Comparables Patiotuerca/Doplim, dic-2026"
MARKET = 0.95


def round100(value: float) -> int:
    return int(round(value / 100.0) * 100)


def factor_year(year: int, anchor_year: int, dep: float) -> float:
    return (1.0 - dep) ** (anchor_year - year)


def factor_km(km: int, anchor_km: int, sensitivity: float) -> float:
    return max(0.75, min(1.20, 1.0 - sensitivity * ((km - anchor_km) / 100_000.0)))


def extreme_km(km: int, kind: str) -> float:
    if kind == "pickup" and km > 300_000:
        return 0.92
    if kind == "light_truck":
        if km > 575_000:
            return 0.85
        if km > 450_000:
            return 0.90
    if kind == "heavy_truck" and km > 575_000:
        return 0.85
    if kind == "van" and km > 400_000:
        return 0.90
    return 1.0


# Anclas de mercado verificadas para la flota de 30 unidades del libro base.
# modelo: (ancla, año_ancla, km_ancla, factor_config, dep, sens_km, precio_nuevo,
#          techo_pct, método, confianza, refs, nota)
MODELS = {
    "Hino Serie 500 GH": (64_000, 2021, 137_000, 1.28, 0.04, 0.03, 95_990, 0.88, "market_comparison", "medium", "C20,C21", "GH como prima de GD 500; alto kilometraje castigado aparte"),
    "Chevrolet FVR": (85_000, 2024, 34, 1.00, 0.04, 0.03, 89_960, 0.88, "market_comparison", "medium", "C12", "FVR 2024 con 34 km como ancla de calle"),
    "Hyundai HD120": (64_000, 2021, 137_000, 0.90, 0.04, 0.03, 65_000, 0.88, "market_comparison", "low", "C21", "Sin HD120 publicado; GD 500 con descuento Hyundai"),
    "Chevrolet NPR": (35_000, 2022, 138_000, 0.95, 0.04, 0.025, 38_990, 0.88, "market_comparison", "low", "C09", "NPR sin comparables 2013-16; NQR 2022 como proxy"),
    "Chevrolet NHR": (26_000, 2022, 283_939, 1.00, 0.045, 0.015, 31_000, 0.90, "market_comparison", "medium", "C05,C08", "NHR con NLR 511 EIV 2022 como proxy"),
    "Chevrolet NQR": (35_000, 2022, 138_000, 1.00, 0.04, 0.025, 40_820, 0.88, "market_comparison", "medium", "C09,C10", "NQR 2022 como ancla directa"),
    "Hino Dutro 300": (30_350, 2022, 184_750, 1.00, 0.045, 0.015, 33_490, 0.90, "market_comparison", "medium", "C18,C19", "Promedio XZU640L 2022/2023"),
    "Hyundai HD78": (34_000, 2018, 217_000, 0.82, 0.04, 0.025, 32_990, 0.88, "market_comparison", "medium", "C13", "HD78 como Hino 816 con descuento de marca"),
    "JAC N80": (13_600, 2021, 152_500, 1.00, 0.045, 0.015, 25_000, 0.85, "market_comparison", "low", "C28", "JAC HFC1035KD como ancla de clase"),
    "Mercedes-Benz Sprinter 515": (68_000, 2026, 0, 1.00, 0.00, 0.00, 68_000, 0.90, "replacement_cost", "low", "", "Sin comparables; costo de reposición por retención"),
    "Chevrolet N300 Max Cargo": (18_990, 2026, 0, 1.00, 0.00, 0.00, 18_990, 0.90, "replacement_cost", "low", "C11,C29", "Sin comparables; costo de reposición por retención"),
    "Hyundai H1": (19_900, 2015, 218_000, 1.00, 0.05, 0.03, 40_000, 0.88, "market_comparison", "medium", "C25,C26,C27", "H1 2015 como última referencia publicada"),
    "Chevrolet D-Max": (19_990, 2015, 337_000, 1.00, 0.05, 0.03, 40_000, 0.88, "market_comparison", "medium", "C38,C42", "D-Max 2015 4x2 como ancla; 2023 para las nuevas"),
    "Toyota Hilux": (31_200, 2015, 199_250, 1.00, 0.05, 0.03, 51_990, 0.88, "market_comparison", "medium", "C47", "Hilux 2015 DC 4x4 diésel como ancla"),
    "Mazda BT-50": (36_400, 2022, 57_000, 1.00, 0.05, 0.03, 46_000, 0.88, "market_comparison", "medium", "C36,C37", "BT-50 2022 4x4 con 57 mil km"),
}

# Retención sobre el precio de reposición para las Sprinter y N300.
RETENTION = {
    # placa: (factor_retencion, nota)
    "UKJ-7689": (0.40, "Sprinter 2020, 257 mil km; retención 40% del costo de reposición"),
    "GYP-8508": (0.37, "Sprinter 2019, 275 mil km; retención 37%"),
    "GDJ-7034": (0.19, "Sprinter 2015, 356 mil km; retención 19%"),
    "UUG-5646": (0.18, "Sprinter 2014, 323 mil km; retención 18%"),
    "ANY-4182": (0.75, "N300 Max Cargo 2023, 111 mil km; retención 75%"),
    "OZY-1289": (0.82, "N300 Max Cargo 2024, 68 mil km; retención 82%"),
}

STATUS_FACTOR = {"active": 1.00, "in_shop": 0.93, "out_of_service": 0.70, "retired": 0.50}

connection = sqlite3.connect(DB)
connection.row_factory = sqlite3.Row
rows = connection.execute(
    "select id, plate, make, model, year, type, base, odometer_km, status from vehicles order by plate"
).fetchall()

out = []
for row in rows:
    model = f"{row['make']} {row['model']}"
    anchor, anchor_year, anchor_km, cfg, dep, sens, new_price, cap, method, confidence, refs, note = MODELS[model]
    km = row["odometer_km"]
    status_factor = STATUS_FACTOR[row["status"]]
    ext = extreme_km(km, row["type"])

    if method == "replacement_cost":
        factor, detail = RETENTION[row["plate"]]
        value = anchor * factor * status_factor * MARKET
        notes = detail
        comps = 0
    else:
        adjusted = anchor * cfg * factor_year(row["year"], anchor_year, dep) * factor_km(km, anchor_km, sens)
        capped = new_price * cap
        notes = note
        if adjusted > capped:
            adjusted = capped
            notes += f"; tope {int(cap * 100)}% del precio nuevo"
        value = adjusted * status_factor * ext * MARKET
        if status_factor < 1:
            notes += f"; ajuste por estado {int(status_factor * 100)}%"
        if ext < 1:
            notes += f"; castigo por km extremo {int(ext * 100)}%"
        comps = len([r for r in refs.split(",") if r])

    value = round100(value)
    out.append({
        "plate": row["plate"],
        "vehicle": model,
        "year": row["year"],
        "type": row["type"],
        "base": row["base"],
        "km": km,
        "status": row["status"],
        "market_value": value,
        "method": method,
        "confidence": confidence,
        "comps": comps,
        "refs": refs,
        "note": notes,
    })

print(f"{'Placa':10} {'Vehículo':28} {'Año':4} {'Km':>9} {'Estado':14} {'Valor':>8} {'Conf.':7}  Nota")
for r in out:
    print(f"{r['plate']:10} {r['vehicle']:28} {r['year']:4} {r['km']:9,} {r['status']:14} {r['market_value']:8,} {r['confidence']:7}  {r['note']}")
print()
print("Total 40:", f"{sum(r['market_value'] for r in out):,}")
print("Activos (sin retired):", f"{sum(r['market_value'] for r in out if r['status'] != 'retired'):,}")

TYPE_LABELS = {
    "heavy_truck": "Camión pesado",
    "light_truck": "Camión liviano",
    "van": "Furgoneta",
    "pickup": "Camioneta",
}
STATUS_LABELS = {
    "active": "Activo",
    "in_shop": "En taller",
    "out_of_service": "Fuera de servicio",
    "retired": "Dado de baja",
}
METHOD_LABELS = {
    "market_comparison": "Comparación de mercado",
    "replacement_cost": "Costo de reposición",
}
CONFIDENCE_LABELS = {"high": "Alta", "medium": "Media", "low": "Baja"}

DATA_TS.parent.mkdir(parents=True, exist_ok=True)
ts = [
    "// Los valores de la flota demo al 4 de diciembre de 2026. Es data de demostración,",
    "// no una fuente de verdad: la valoración se rehace con comparables de mercado.",
    "// La genera docs/valoracion/calcular.py a partir de la flota sembrada.",
    "",
    "export type SeedValuation = {",
    "  plate: string;",
    "  market_value_cents: number;",
    '  method: "market_comparison" | "replacement_cost";',
    '  confidence: "high" | "medium" | "low";',
    "  comparables_count: number;",
    "  source: string;",
    "  notes: string;",
    "};",
    "",
    "export const FLEET_VALUATIONS: readonly SeedValuation[] = [",
]
for r in out:
    ts.append(
        "  { "
        + f"plate: {json.dumps(r['plate'])}, "
        + f"market_value_cents: {r['market_value'] * 100}, "
        + f"method: {json.dumps(r['method'])}, "
        + f"confidence: {json.dumps(r['confidence'])}, "
        + f"comparables_count: {r['comps']}, "
        + f"source: {json.dumps(SOURCE)}, "
        + f"notes: {json.dumps(r['note'], ensure_ascii=False)} "
        + "},"
    )
ts.extend(["];", ""])
DATA_TS.write_text("\n".join(ts), encoding="utf-8")

with CSV_OUT.open("w", encoding="utf-8-sig", newline="") as f:
    writer = csv.writer(f, delimiter=";")
    writer.writerow([
        "Placa", "Vehículo", "Año", "Tipo", "Sede", "Km", "Estado",
        "Valor mercado USD", "Método", "Confianza", "Comparables", "Fuente", "Nota",
    ])
    for r in out:
        writer.writerow([
            r["plate"], r["vehicle"], r["year"], TYPE_LABELS[r["type"]], r["base"],
            r["km"], STATUS_LABELS[r["status"]], r["market_value"],
            METHOD_LABELS[r["method"]], CONFIDENCE_LABELS[r["confidence"]],
            r["comps"], SOURCE, r["note"],
        ])
print()
print("Escrito:", DATA_TS)
print("Escrito:", CSV_OUT)
