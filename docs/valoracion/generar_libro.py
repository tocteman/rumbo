# Genera el libro de valoración de la flota demo de Rumbo a partir de los CSV de
# esta carpeta. No modifica el libro original: crea un archivo nuevo.
import csv
from collections import defaultdict
from pathlib import Path
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

HERE = Path(__file__).parent
DETAIL_CSV = HERE / "valuacion_flota_rumbo.csv"
COMPS_CSV = HERE / "comparables.csv"
OUT = HERE / "Valuacion_Flota_Rumbo_Dic2026.xlsx"

NAVY = "17324D"
BLUE = "0B6BCB"
LIGHT_BLUE = "EAF3FB"
GREY = "F4F6F8"
LINE = "D6DEE7"
WHITE = "FFFFFF"
GREEN = "E8F5EC"
AMBER = "FFF4D6"
RED = "FDE8E8"

thin = Side(style="thin", color=LINE)
BORDER = Border(left=thin, right=thin, top=thin, bottom=thin)
TITLE_FONT = Font(name="Calibri", size=18, bold=True, color=NAVY)
SUBTITLE_FONT = Font(name="Calibri", size=10, color="5B6B7A")
SECTION_FONT = Font(name="Calibri", size=11, bold=True, color=WHITE)
HEADER_FONT = Font(name="Calibri", size=10, bold=True, color=WHITE)
BODY_FONT = Font(name="Calibri", size=10, color="24313D")
MUTED_FONT = Font(name="Calibri", size=9, color="5B6B7A")
MONEY = '"$"#,##0'
KM = '#,##0'


def read_csv(path: Path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f, delimiter=";"))


def style_title(ws, title: str, subtitle: str, last_col: int) -> None:
    ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=last_col)
    ws.cell(1, 1, title).font = TITLE_FONT
    ws.cell(1, 1).alignment = Alignment(vertical="center")
    ws.row_dimensions[1].height = 28
    ws.merge_cells(start_row=2, start_column=1, end_row=2, end_column=last_col)
    ws.cell(2, 1, subtitle).font = SUBTITLE_FONT
    ws.cell(2, 1).alignment = Alignment(vertical="center")
    ws.sheet_view.showGridLines = False


def section(ws, row: int, title: str, last_col: int) -> None:
    ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=last_col)
    cell = ws.cell(row, 1, title)
    cell.font = SECTION_FONT
    cell.fill = PatternFill("solid", fgColor=NAVY)
    cell.alignment = Alignment(horizontal="left", vertical="center")
    ws.row_dimensions[row].height = 20


def header(ws, row: int, labels: list[str]) -> None:
    for column, label in enumerate(labels, start=1):
        cell = ws.cell(row, column, label)
        cell.font = HEADER_FONT
        cell.fill = PatternFill("solid", fgColor=BLUE)
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = BORDER
    ws.row_dimensions[row].height = 28


def body_cell(cell, *, money=False, km=False, wrap=True) -> None:
    cell.font = BODY_FONT
    cell.border = BORDER
    cell.alignment = Alignment(vertical="center", wrap_text=wrap)
    if money:
        cell.number_format = MONEY
    elif km:
        cell.number_format = KM


def set_widths(ws, widths: list[int]) -> None:
    for index, width in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(index)].width = width


def build_summary(ws, rows: list[dict[str, str]]) -> None:
    style_title(
        ws,
        "VALORACIÓN DE MERCADO DE LA FLOTA - RUMBO",
        "Fecha de valoración: 4 de diciembre de 2026  |  Moneda: USD  |  Fuente: oferta publicada en Ecuador (Patiotuerca, Doplim) ajustada",
        5,
    )
    set_widths(ws, [32, 13, 18, 18, 10])

    active = [r for r in rows if r["Estado"] != "Dado de baja"]
    retired = [r for r in rows if r["Estado"] == "Dado de baja"]
    total_active = sum(int(r["Valor mercado USD"]) for r in active)
    total_retired = sum(int(r["Valor mercado USD"]) for r in retired)
    total = total_active + total_retired

    section(ws, 4, "RESUMEN DE VALOR", 5)
    header(ws, 5, ["Concepto", "Vehículos", "Valor total (USD)", "Valor promedio (USD)", ""])
    summary = [
        ("Flota operativa", len(active), total_active, round(total_active / len(active))),
        ("Dados de baja", len(retired), total_retired, round(total_retired / len(retired))),
        ("Total flota", len(rows), total, round(total / len(rows))),
    ]
    for offset, (label, count, amount, average) in enumerate(summary, start=6):
        ws.cell(offset, 1, label)
        ws.cell(offset, 2, count)
        ws.cell(offset, 3, amount)
        ws.cell(offset, 4, average)
        for column in (1, 2, 3, 4):
            body_cell(ws.cell(offset, column), money=column in (3, 4))
        ws.cell(offset, 1).font = Font(name="Calibri", size=10, bold=label == "Total flota")
        if label == "Total flota":
            for column in range(1, 6):
                ws.cell(offset, column).fill = PatternFill("solid", fgColor=LIGHT_BLUE)

    section(ws, 10, "VALOR POR SEDE (FLOTA OPERATIVA)", 5)
    header(ws, 11, ["Sede", "Vehículos", "Valor total (USD)", "Valor promedio (USD)", ""])
    by_base = defaultdict(list)
    for row in active:
        by_base[row["Sede"]].append(int(row["Valor mercado USD"]))
    for offset, base in enumerate(("Cuenca", "Guayaquil"), start=12):
        values = by_base[base]
        ws.cell(offset, 1, base)
        ws.cell(offset, 2, len(values))
        ws.cell(offset, 3, sum(values))
        ws.cell(offset, 4, round(sum(values) / len(values)))
        for column in (1, 2, 3, 4):
            body_cell(ws.cell(offset, column), money=column in (3, 4))

    section(ws, 16, "VALOR POR CATEGORÍA (FLOTA OPERATIVA)", 5)
    header(ws, 17, ["Categoría", "Vehículos", "Valor total (USD)", "Valor promedio (USD)", ""])
    by_type = defaultdict(list)
    for row in active:
        by_type[row["Tipo"]].append(int(row["Valor mercado USD"]))
    order = ["Camión pesado", "Camión liviano", "Camioneta", "Furgoneta"]
    for offset, kind in enumerate(order, start=18):
        values = by_type[kind]
        ws.cell(offset, 1, kind)
        ws.cell(offset, 2, len(values))
        ws.cell(offset, 3, sum(values))
        ws.cell(offset, 4, round(sum(values) / len(values)))
        for column in (1, 2, 3, 4):
            body_cell(ws.cell(offset, column), money=column in (3, 4))

    section(ws, 24, "CONFIANZA Y MÉTODO (FLOTA OPERATIVA)", 5)
    header(ws, 25, ["Criterio", "Vehículos", "Valor total (USD)", "Participación del valor", ""])
    metrics = []
    for label in ("Alta", "Media", "Baja"):
        subset = [r for r in active if r["Confianza"] == label]
        metrics.append((f"Confianza {label.lower()}", subset))
    for label in ("Comparación de mercado", "Costo de reposición"):
        subset = [r for r in active if r["Método"] == label]
        metrics.append((label, subset))
    for offset, (label, subset) in enumerate(metrics, start=26):
        amount = sum(int(r["Valor mercado USD"]) for r in subset)
        ws.cell(offset, 1, label)
        ws.cell(offset, 2, len(subset))
        ws.cell(offset, 3, amount)
        ws.cell(offset, 4, amount / total_active)
        for column in (1, 2, 3, 4):
            body_cell(ws.cell(offset, column), money=column == 3)
        ws.cell(offset, 4).number_format = "0.0%"

    section(ws, 33, "NOTAS", 5)
    notes = [
        "El libro fuente de 30 unidades no coincide con las 40 unidades sembradas en Rumbo; esta valoración se recalculó para las placas actuales con la misma metodología y los mismos 47 comparables.",
        "Valores de mercado estimados, no precios de transacción confirmados. Se aplicó un descuento de 5% sobre el precio anunciado.",
        "Los dados de baja se valúan como realización, pero quedan fuera del total operativo y de la vista por omisión de la flota.",
        "La valoración es una foto al 4 dic 2026: no incorpora una inspección física ni costos de reparación específicos.",
        "Actualización recomendada: trimestral, o cuando cambie el kilometraje o el estado de una unidad de forma relevante.",
    ]
    for index, note in enumerate(notes, start=34):
        ws.merge_cells(start_row=index, start_column=1, end_row=index, end_column=5)
        cell = ws.cell(index, 1, f"• {note}")
        cell.font = MUTED_FONT
        cell.alignment = Alignment(vertical="top", wrap_text=True)
        ws.row_dimensions[index].height = max(30, 15 * (len(note) // 85 + 1))

    ws.freeze_panes = "A6"
    ws.sheet_properties.tabColor = BLUE


def build_detail(ws, rows: list[dict[str, str]]) -> None:
    style_title(
        ws,
        "DETALLE DE VALORACIÓN",
        "Una fila por vehículo. El valor es de mercado, en USD, y está redondeado a 100.",
        13,
    )
    headers = ["Placa", "Vehículo", "Año", "Tipo", "Sede", "Km", "Estado", "Valor mercado", "Método", "Confianza", "Comparables", "Fuente", "Nota"]
    header(ws, 4, headers)
    for offset, row in enumerate(rows, start=5):
        values = [
            row["Placa"], row["Vehículo"], int(row["Año"]), row["Tipo"], row["Sede"],
            int(row["Km"]), row["Estado"], int(row["Valor mercado USD"]), row["Método"],
            row["Confianza"], int(row["Comparables"]), row["Fuente"], row["Nota"],
        ]
        for column, value in enumerate(values, start=1):
            cell = ws.cell(offset, column, value)
            body_cell(cell, money=column == 8, km=column == 6)
            if column == 11:
                cell.alignment = Alignment(horizontal="center", vertical="center")
        fill = {"Alta": GREEN, "Media": AMBER, "Baja": RED}.get(row["Confianza"])
        if fill:
            ws.cell(offset, 10).fill = PatternFill("solid", fgColor=fill)
        if row["Estado"] == "Dado de baja":
            for column in range(1, 14):
                ws.cell(offset, column).font = Font(name="Calibri", size=10, color="5B6B7A", italic=True)
        ws.row_dimensions[offset].height = max(30, 15 * (len(row["Nota"]) // 55 + 1))

    total_row = 5 + len(rows)
    ws.merge_cells(start_row=total_row, start_column=1, end_row=total_row, end_column=7)
    cell = ws.cell(total_row, 1, f"TOTAL {len(rows)} VEHÍCULOS")
    cell.font = Font(name="Calibri", size=10, bold=True, color=WHITE)
    cell.fill = PatternFill("solid", fgColor=NAVY)
    cell.border = BORDER
    cell.alignment = Alignment(horizontal="right", vertical="center")
    total_cell = ws.cell(total_row, 8, sum(int(r["Valor mercado USD"]) for r in rows))
    total_cell.font = Font(name="Calibri", size=10, bold=True, color=WHITE)
    total_cell.fill = PatternFill("solid", fgColor=NAVY)
    total_cell.number_format = MONEY
    total_cell.alignment = Alignment(horizontal="right", vertical="center")
    for column in range(9, 14):
        ws.cell(total_row, column).fill = PatternFill("solid", fgColor=NAVY)
        ws.cell(total_row, column).border = BORDER

    set_widths(ws, [12, 29, 7, 16, 12, 11, 17, 15, 24, 11, 13, 38, 62])
    ws.freeze_panes = "A5"
    ws.auto_filter.ref = f"A4:M{4 + len(rows)}"
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth = 1
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.sheet_properties.tabColor = "5B8DB8"


def build_comparables(ws, comps: list[dict[str, str]]) -> None:
    style_title(
        ws,
        "COMPARABLES DE MERCADO",
        "Anuncios publicados en Ecuador usados como ancla. Precios anunciados, no transacciones cerradas.",
        8,
    )
    headers = ["ID", "Modelo", "Año", "Km", "Ciudad", "Precio USD", "URL", "Observación"]
    header(ws, 4, headers)
    for offset, comp in enumerate(comps, start=5):
        values = [
            comp["ID"], comp["Modelo"], int(comp["Anio"]), int(comp["Km"]) if comp["Km"] else "s/d", comp["Ciudad"],
            int(float(comp["Precio USD"])), comp["URL"], comp["Observacion"],
        ]
        for column, value in enumerate(values, start=1):
            cell = ws.cell(offset, column, value)
            body_cell(cell, money=column == 6, km=column == 4)
        url_cell = ws.cell(offset, 7)
        url_cell.hyperlink = comp["URL"]
        url_cell.font = Font(name="Calibri", size=10, color="0563C1", underline="single")
        ws.row_dimensions[offset].height = 30

    set_widths(ws, [7, 33, 7, 11, 12, 13, 75, 45])
    ws.freeze_panes = "A5"
    ws.auto_filter.ref = f"A4:H{4 + len(comps)}"
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth = 1
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.sheet_properties.tabColor = "8AB6D6"


def build_method(ws) -> None:
    style_title(
        ws,
        "METODOLOGÍA Y SUPUESTOS",
        "Comparación de mercado con grilla de ajustes explícita. Valor de referencia, no tasación formal.",
        2,
    )
    set_widths(ws, [26, 115])
    rows = [
        ("Enfoque", "Comparación de mercado: se identifican anuncios vigentes en Ecuador, se normalizan a la unidad objetivo y se aplica una grilla de ajustes explícita."),
        ("Fórmula", "Valor = precio ancla × factor de configuración × factor de año × factor de km × factor de estado × factor de km extremo × 0,95 (precio anunciado → transacción). Redondeo a USD 100."),
        ("Anclas", "47 anuncios de Patiotuerca y Doplim, diciembre 2026. Se usaron como ancla unidades del mismo modelo o del modelo más cercano disponible."),
        ("Factor año", "Camión liviano 4,5%; camión medio/pesado 4,0%; camioneta 5,0%; furgoneta/van 5,0%. Para unidades más nuevas que el ancla, el factor se aplica a la inversa."),
        ("Factor km", "Sensibilidad por cada 100.000 km respecto del ancla: liviano 1,5%; medio/pesado 2,5%-3,0%; camioneta/furgoneta 3,0%. Acotado entre 0,75 y 1,20."),
        ("Factor estado", "Activo 1,00; en taller 0,93; fuera de servicio 0,70; dado de baja 0,50 para valor de realización."),
        ("Km extremo", "Camionetas sobre 300.000 km: 0,92. Camiones livianos sobre 450.000 km: 0,90; sobre 575.000 km: 0,85. Pesados sobre 575.000 km: 0,85. Furgonetas sobre 400.000 km: 0,90."),
        ("Techo", "Unidades 2024-2026: el valor no supera 88%-90% del precio de lista del equivalente nuevo. El techo se aplica antes del descuento de mercado."),
        ("Precios nuevos", "Chevrolet NPR 38.990; NQR 40.820; NHR 31.000; FVR 89.960; Hino Dutro 33.490; Hino GH 95.990; Hyundai HD78 32.990; Hyundai HD120 65.000; Toyota Hilux 51.990; Mazda BT-50 46.000; D-Max 40.000; Sprinter 515 68.000; N300 Max Cargo 18.990."),
        ("Costo de reposición", "Sprinter 515 y N300 Max Cargo no tienen comparables directos publicados. Se valoran por retención del costo de reposición: 18%-40% en Sprinter y 75%-82% en N300, según año y km. Confianza baja."),
        ("Dados de baja", "Se valoran con factor 0,50 como valor de realización. No entran en el total operativo de la flota."),
        ("Límites", "No hay inspección física ni presupuesto de reparaciones. Los precios son anuncios negociables. La muestra de Sprinter, N300, HD120, HD78, JAC N80 y NPR 2013-2016 es reducida; esas unidades llevan confianza baja."),
        ("Fecha", "4 de diciembre de 2026. Los valores no incorporan variaciones posteriores del mercado."),
        ("Uso", "Referencia para análisis financiero y gestión de activos. No reemplaza una tasación formal para venta, garantía o auditoría."),
    ]
    header(ws, 4, ["Concepto", "Detalle"])
    for offset, (label, detail) in enumerate(rows, start=5):
        cell = ws.cell(offset, 1, label)
        body_cell(cell)
        cell.font = Font(name="Calibri", size=10, bold=True, color=NAVY)
        cell.alignment = Alignment(vertical="top", wrap_text=True)
        detail_cell = ws.cell(offset, 2, detail)
        body_cell(detail_cell)
        detail_cell.alignment = Alignment(vertical="top", wrap_text=True)
        ws.row_dimensions[offset].height = max(30, 15 * (len(detail) // 105 + 1))
    ws.freeze_panes = "A5"
    ws.sheet_properties.tabColor = "B9CDDD"


def build_integration(ws) -> None:
    style_title(
        ws,
        "INTEGRACIÓN EN RUMBO",
        "Qué se guarda, dónde se muestra y qué decisiones resuelve la interfaz.",
        3,
    )
    set_widths(ws, [32, 34, 78])
    section(ws, 4, "CAMBIO DE BASE DE DATOS: NUEVA TABLA vehicle_valuations", 3)
    header(ws, 5, ["Campo", "Tipo", "Regla"])
    fields = [
        ("id", "INTEGER PK", "Identificador de la valoración."),
        ("vehicle_id", "INTEGER FK", "Vehículo valorado; ON DELETE CASCADE."),
        ("valued_on", "TEXT (YYYY-MM-DD)", "Fecha de la valoración. La más reciente es la vigente."),
        ("market_value_cents", "INTEGER", "Valor de mercado en céntimos de USD; nunca cero por falta de dato."),
        ("odometer_km", "INTEGER", "Kilometraje al momento de valorar; foto histórica."),
        ("status", "TEXT", "Estado del vehículo al momento de valorar (active, in_shop, out_of_service, retired)."),
        ("method", "TEXT", "market_comparison o replacement_cost."),
        ("confidence", "TEXT", "high, medium o low."),
        ("comparables_count", "INTEGER", "Cantidad de anuncios usados como ancla."),
        ("source", "TEXT", "Fuente o lote de comparables."),
        ("notes", "TEXT", "Explicación breve del ajuste y sus límites."),
        ("created_at", "TEXT UTC ISO", "Cuándo se cargó la fila."),
        ("Índice único", "vehicle_id + valued_on", "Una valoración por vehículo y día; permite historial sin duplicados."),
    ]
    for offset, row in enumerate(fields, start=6):
        for column, value in enumerate(row, start=1):
            body_cell(ws.cell(offset, column, value), wrap=True)
        ws.cell(offset, 1).font = Font(name="Calibri", size=10, bold=True, color=NAVY)
        ws.row_dimensions[offset].height = max(24, 15 * (len(row[2]) // 78 + 1))

    section(ws, 21, "UBICACIÓN EN LA INTERFAZ", 3)
    header(ws, 22, ["Pantalla", "Ubicación", "Qué muestra"])
    locations = [
        ("Vehículos", "Encabezado", "«Valor de flota»: suma de la flota operativa, junto al conteo de vehículos y bajas."),
        ("Vehículos · tarjetas", "Pie de cada tarjeta", "Valor de mercado de la unidad, debajo del estado de servicio."),
        ("Vehículos · tabla", "Nueva columna «Valor»", "Valor alineado a la derecha y ordenable, entre Odómetro y Conductor."),
        ("Vehículo · Resumen", "Cuarta cifra", "«Valor de mercado» con fecha y confianza."),
        ("Vehículo · Resumen", "Tarjeta «Cómo se valoró»", "Método, confianza, cantidad de comparables, fuente y nota."),
        ("Vehículo · edición", "No se muestra", "El valor es de solo lectura: se carga desde el análisis, no se digita en el formulario."),
    ]
    for offset, row in enumerate(locations, start=23):
        for column, value in enumerate(row, start=1):
            body_cell(ws.cell(offset, column, value), wrap=True)
        ws.cell(offset, 1).font = Font(name="Calibri", size=10, bold=True, color=NAVY)
        ws.row_dimensions[offset].height = 30

    section(ws, 30, "PREGUNTAS QUE RESUELVE LA INTERFAZ", 3)
    header(ws, 31, ["Pregunta", "Decisión", "Por qué"])
    questions = [
        ("¿Cuánto vale el vehículo hoy?", "Mostrar la última valoración por fecha.", "El activo cambia de valor; una columna fija en vehicles perdería el historial."),
        ("¿Cuánto vale la flota?", "Sumar solo unidades no dadas de baja.", "Los dados de baja no son capacidad operativa; su realización se informa aparte."),
        ("¿De cuándo es el valor?", "Mostrar valued_on junto al monto.", "Un valor sin fecha no sirve para análisis financiero."),
        ("¿Qué tan confiable es?", "Etiqueta Alta / Media / Baja y nota explicativa.", "La confianza depende de la muestra y de si hubo comparables directos."),
        ("¿Qué pasa si no hay valoración?", "Mostrar «—» o «Sin valoración», nunca USD 0.", "Cero es un dato falso; la ausencia es una decisión de visualización."),
        ("¿Se puede editar?", "No en esta fase; solo lectura.", "La valoración viene de un lote de comparables, no de una captura manual."),
        ("¿Incluye los dados de baja?", "Sí en la tabla; no en el total operativo.", "Se conserva el valor de realización sin distorsionar la métrica de flota."),
        ("¿En qué moneda?", "USD, formato es-EC.", "Es la moneda de operación en Ecuador."),
    ]
    for offset, row in enumerate(questions, start=32):
        for column, value in enumerate(row, start=1):
            body_cell(ws.cell(offset, column, value), wrap=True)
        ws.row_dimensions[offset].height = max(32, 15 * (max(len(row[1]) // 34, len(row[2]) // 78) + 1))
    ws.sheet_properties.tabColor = "F2B84B"


rows = read_csv(DETAIL_CSV)
comps = read_csv(COMPS_CSV)

wb = Workbook()
ws = wb.active
ws.title = "Resumen"
build_summary(ws, rows)

ws = wb.create_sheet("Detalle")
build_detail(ws, rows)

ws = wb.create_sheet("Comparables")
build_comparables(ws, comps)

ws = wb.create_sheet("Metodología")
build_method(ws)

ws = wb.create_sheet("Integración")
build_integration(ws)

wb.save(OUT)
print(f"Escrito: {OUT}")
