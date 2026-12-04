// Los valores de la flota demo al 4 de diciembre de 2026. Es data de demostración,
// no una fuente de verdad: la valoración se rehace con comparables de mercado.
// La genera docs/valoracion/calcular.py a partir de la flota sembrada.

export type SeedValuation = {
  plate: string;
  market_value_cents: number;
  method: "market_comparison" | "replacement_cost";
  confidence: "high" | "medium" | "low";
  comparables_count: number;
  source: string;
  notes: string;
};

export const FLEET_VALUATIONS: readonly SeedValuation[] = [
  { plate: "AAR-4803", market_value_cents: 1840000, method: "market_comparison", confidence: "medium", comparables_count: 2, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "Promedio XZU640L 2022/2023" },
  { plate: "ABL-5142", market_value_cents: 2140000, method: "market_comparison", confidence: "medium", comparables_count: 2, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "NQR 2022 como ancla directa" },
  { plate: "ACE-3979", market_value_cents: 1850000, method: "market_comparison", confidence: "medium", comparables_count: 2, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "GH como prima de GD 500; alto kilometraje castigado aparte; ajuste por estado 50%; castigo por km extremo 85%" },
  { plate: "ACF-8848", market_value_cents: 3100000, method: "market_comparison", confidence: "medium", comparables_count: 2, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "NQR 2022 como ancla directa" },
  { plate: "ADF-7145", market_value_cents: 4560000, method: "market_comparison", confidence: "medium", comparables_count: 2, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "GH como prima de GD 500; alto kilometraje castigado aparte; castigo por km extremo 85%" },
  { plate: "AGO-4745", market_value_cents: 2530000, method: "market_comparison", confidence: "medium", comparables_count: 2, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "BT-50 2022 4x4 con 57 mil km" },
  { plate: "AGY-6857", market_value_cents: 2420000, method: "market_comparison", confidence: "medium", comparables_count: 2, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "D-Max 2015 4x2 como ancla; 2023 para las nuevas" },
  { plate: "AIM-5923", market_value_cents: 2460000, method: "market_comparison", confidence: "medium", comparables_count: 1, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "HD78 como Hino 816 con descuento de marca" },
  { plate: "ANX-8366", market_value_cents: 1710000, method: "market_comparison", confidence: "medium", comparables_count: 3, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "H1 2015 como última referencia publicada" },
  { plate: "ANY-4182", market_value_cents: 1260000, method: "replacement_cost", confidence: "low", comparables_count: 0, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "N300 Max Cargo 2023, 111 mil km; retención 75%" },
  { plate: "AOC-8502", market_value_cents: 1430000, method: "market_comparison", confidence: "medium", comparables_count: 3, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "H1 2015 como última referencia publicada; castigo por km extremo 90%" },
  { plate: "AOD-6647", market_value_cents: 2810000, method: "market_comparison", confidence: "low", comparables_count: 1, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "NPR sin comparables 2013-16; NQR 2022 como proxy" },
  { plate: "APN-4910", market_value_cents: 4140000, method: "market_comparison", confidence: "medium", comparables_count: 1, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "Hilux 2015 DC 4x4 diésel como ancla" },
  { plate: "APZ-4266", market_value_cents: 1630000, method: "market_comparison", confidence: "medium", comparables_count: 2, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "NHR con NLR 511 EIV 2022 como proxy; ajuste por estado 93%" },
  { plate: "AUV-6748", market_value_cents: 2610000, method: "market_comparison", confidence: "medium", comparables_count: 1, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "HD78 como Hino 816 con descuento de marca" },
  { plate: "AUY-9479", market_value_cents: 1800000, method: "market_comparison", confidence: "medium", comparables_count: 2, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "GH como prima de GD 500; alto kilometraje castigado aparte; ajuste por estado 50%; castigo por km extremo 85%" },
  { plate: "AVH-9267", market_value_cents: 5600000, method: "market_comparison", confidence: "medium", comparables_count: 2, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "GH como prima de GD 500; alto kilometraje castigado aparte; ajuste por estado 93%" },
  { plate: "AXW-9671", market_value_cents: 2810000, method: "market_comparison", confidence: "low", comparables_count: 1, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "NPR sin comparables 2013-16; NQR 2022 como proxy" },
  { plate: "AZR-6662", market_value_cents: 6890000, method: "market_comparison", confidence: "medium", comparables_count: 1, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "FVR 2024 con 34 km como ancla de calle" },
  { plate: "GAG-8453", market_value_cents: 3260000, method: "market_comparison", confidence: "low", comparables_count: 1, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "NPR sin comparables 2013-16; NQR 2022 como proxy; tope 88% del precio nuevo" },
  { plate: "GCY-9342", market_value_cents: 4230000, method: "market_comparison", confidence: "low", comparables_count: 1, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "Sin HD120 publicado; GD 500 con descuento Hyundai" },
  { plate: "GDJ-7034", market_value_cents: 1230000, method: "replacement_cost", confidence: "low", comparables_count: 0, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "Sprinter 2015, 356 mil km; retención 19%" },
  { plate: "GGM-3056", market_value_cents: 2280000, method: "market_comparison", confidence: "medium", comparables_count: 2, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "NHR con NLR 511 EIV 2022 como proxy" },
  { plate: "GLX-7322", market_value_cents: 2750000, method: "market_comparison", confidence: "medium", comparables_count: 2, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "D-Max 2015 4x2 como ancla; 2023 para las nuevas" },
  { plate: "GME-6630", market_value_cents: 1950000, method: "market_comparison", confidence: "medium", comparables_count: 2, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "D-Max 2015 4x2 como ancla; 2023 para las nuevas" },
  { plate: "GND-9867", market_value_cents: 760000, method: "market_comparison", confidence: "low", comparables_count: 1, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "JAC HFC1035KD como ancla de clase; castigo por km extremo 90%" },
  { plate: "GNU-7909", market_value_cents: 5430000, method: "market_comparison", confidence: "low", comparables_count: 1, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "Sin HD120 publicado; GD 500 con descuento Hyundai; tope 88% del precio nuevo" },
  { plate: "GRT-2205", market_value_cents: 2650000, method: "market_comparison", confidence: "medium", comparables_count: 2, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "NHR con NLR 511 EIV 2022 como proxy; tope 90% del precio nuevo" },
  { plate: "GVT-2438", market_value_cents: 4350000, method: "market_comparison", confidence: "medium", comparables_count: 1, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "Hilux 2015 DC 4x4 diésel como ancla; tope 88% del precio nuevo" },
  { plate: "GYP-8508", market_value_cents: 2390000, method: "replacement_cost", confidence: "low", comparables_count: 0, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "Sprinter 2019, 275 mil km; retención 37%" },
  { plate: "GZO-3786", market_value_cents: 1700000, method: "market_comparison", confidence: "medium", comparables_count: 2, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "Promedio XZU640L 2022/2023; castigo por km extremo 90%" },
  { plate: "OCE-2636", market_value_cents: 1430000, method: "market_comparison", confidence: "medium", comparables_count: 2, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "NHR con NLR 511 EIV 2022 como proxy; castigo por km extremo 90%" },
  { plate: "OHM-2596", market_value_cents: 3420000, method: "market_comparison", confidence: "medium", comparables_count: 1, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "FVR 2024 con 34 km como ancla de calle; castigo por km extremo 85%" },
  { plate: "OZY-1289", market_value_cents: 1480000, method: "replacement_cost", confidence: "low", comparables_count: 0, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "N300 Max Cargo 2024, 68 mil km; retención 82%" },
  { plate: "UFZ-2342", market_value_cents: 2490000, method: "market_comparison", confidence: "medium", comparables_count: 2, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "Promedio XZU640L 2022/2023" },
  { plate: "UJB-4592", market_value_cents: 2340000, method: "market_comparison", confidence: "low", comparables_count: 1, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "NPR sin comparables 2013-16; NQR 2022 como proxy" },
  { plate: "UKJ-7689", market_value_cents: 2580000, method: "replacement_cost", confidence: "low", comparables_count: 0, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "Sprinter 2020, 257 mil km; retención 40% del costo de reposición" },
  { plate: "UUG-5646", market_value_cents: 1160000, method: "replacement_cost", confidence: "low", comparables_count: 0, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "Sprinter 2014, 323 mil km; retención 18%" },
  { plate: "UVF-3895", market_value_cents: 1240000, method: "market_comparison", confidence: "low", comparables_count: 1, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "NPR sin comparables 2013-16; NQR 2022 como proxy; ajuste por estado 70%; castigo por km extremo 90%" },
  { plate: "UXA-9716", market_value_cents: 2830000, method: "market_comparison", confidence: "low", comparables_count: 1, source: "Comparables Patiotuerca/Doplim, dic-2026", notes: "NPR sin comparables 2013-16; NQR 2022 como proxy" },
];
