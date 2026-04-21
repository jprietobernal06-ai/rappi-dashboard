"""
app.py
------
Servidor Flask del Rappi Dashboard.
Lee directamente los CSVs de la carpeta data/ sin necesitar prepare_data.py.

Endpoints:
  GET  /                     → Dashboard principal
  GET  /api/data             → Serie temporal (con filtros opcionales)
  GET  /api/stats            → Estadísticas globales
  GET  /api/daily            → Promedio por día
  GET  /api/hourly           → Patrón por hora
  POST /api/chat             → Chatbot via Ollama (local)
"""

import csv
import glob
import json
import os
import threading
import requests
from datetime import datetime
from flask import Flask, jsonify, render_template, request
from collections import defaultdict


# ── Config ─────────────────────────────────────────────────────
OLLAMA_URL   = "http://localhost:11434/api/chat"
OLLAMA_MODEL = "llama3.2"          # cambia si usas otro modelo
DATA_FOLDER  = "data"              # carpeta con los CSVs
MAX_POINTS   = 2000                # máximo de puntos que manda al frontend
# ───────────────────────────────────────────────────────────────

app = Flask(__name__)


# ── Helpers de procesamiento ────────────────────────────────────
def _find_worst_drops_simple(points: list, window: int = 60, threshold: float = 0.10) -> list:
    """Detecta caídas > threshold% en una ventana de `window` puntos."""
    drops = []
    for i in range(window, len(points)):
        prev = points[i - window]["v"]
        curr = points[i]["v"]
        if prev > 0:
            pct_drop = (prev - curr) / prev
            if pct_drop >= threshold:
                drops.append({
                    "time": points[i]["t"],
                    "val":  curr,
                    "pct":  round(pct_drop * 100, 1),
                })
    drops.sort(key=lambda x: x["pct"], reverse=True)
    return drops[:5]


# ── Carga y procesamiento de CSVs ───────────────────────────────
def _parse_timestamp(ts_str: str):
    """Convierte el timestamp del header del CSV a datetime. Igual que prepare_data.py."""
    try:
        clean = ts_str.split(" GMT")[0].strip()
        return datetime.strptime(clean, "%a %b %d %Y %H:%M:%S")
    except Exception:
        return None


def load_csvs() -> tuple[list, dict]:
    """
    Lee todos los CSVs de data/.
    Formato: header con fecha en columna 5+, fila de datos con el valor.
    Lógica idéntica a prepare_data.py (que ya funcionaba).
    """
    pattern = os.path.join(DATA_FOLDER, "*.csv")
    files   = sorted(glob.glob(pattern))

    if not files:
        print(f"❌ No se encontraron CSVs en '{DATA_FOLDER}/'")
        return [], {}

    print(f"📂 Leyendo {len(files)} archivos CSV en '{DATA_FOLDER}/'...")

    all_points = {}

    for filepath in files:
        try:
            with open(filepath, encoding="utf-8") as f:
                reader = csv.reader(f)
                rows   = list(reader)

            if len(rows) < 2:
                continue

            header     = rows[0]
            timestamps = header[4:]          # columnas desde la 5 en adelante

            for row in rows[1:]:
                values = row[4:]
                for ts_str, val_str in zip(timestamps, values):
                    if not val_str.strip():
                        continue
                    dt = _parse_timestamp(ts_str)
                    if dt is None:
                        continue
                    try:
                        val = int(val_str)
                        key = dt.isoformat()
                        if key not in all_points:
                            all_points[key] = []
                        all_points[key].append(val)
                    except ValueError:
                        pass
        except Exception as e:
            print(f"   ⚠️  Error en {filepath}: {e}")

    if not all_points:
        print("❌ No se pudo extraer ningún punto.")
        return [], {}

    # Promediar valores duplicados y ordenar
    raw_points = sorted(
        [{"t": k, "v": int(sum(v) / len(v))} for k, v in all_points.items()],
        key=lambda x: x["t"]
    )

    print(f"   ✅ {len(raw_points):,} puntos extraídos")

    # ── Construir STATS ─────────────────────────────────────────
    vals     = [p["v"] for p in raw_points]
    non_zero = [v for v in vals if v > 0]

    by_day_tmp = defaultdict(list)
    for p in raw_points:
        by_day_tmp[p["t"][:10]].append(p["v"])

    by_day = {}
    for day, v in sorted(by_day_tmp.items()):
        non_z = [x for x in v if x > 0]
        by_day[day] = {
            "avg":        int(sum(v) / len(v)),
            "min":        int(min(v)),
            "max":        int(max(v)),
            "uptime_pct": round(len(non_z) / len(v) * 100, 2),
            "count":      len(v),
        }

    worst_drops = _find_worst_drops_simple(raw_points)

    stats = {
        "total_points": len(raw_points),
        "date_range": {
            "start": raw_points[0]["t"],
            "end":   raw_points[-1]["t"],
        },
        "overall": {
            "avg":        int(sum(vals) / len(vals)) if vals else 0,
            "max":        int(max(vals))             if vals else 0,
            "min":        int(min(vals))             if vals else 0,
            "uptime_pct": round(len(non_zero) / len(vals) * 100, 2) if vals else 0,
        },
        "by_day":      by_day,
        "worst_drops": worst_drops,
    }

    print(f"✅ Datos listos: {stats['date_range']['start']} → {stats['date_range']['end']}")
    return raw_points, stats


# ── Cargar datos en background (para que Flask arranque ya) ──────
RAW_POINTS = []
STATS      = {}
DATA_READY = False

def _background_load():
    global RAW_POINTS, STATS, DATA_READY
    RAW_POINTS, STATS = load_csvs()
    DATA_READY = True
    print("✅ Datos listos — el dashboard ya puede usarse completamente.")

threading.Thread(target=_background_load, daemon=True).start()


# ── Helpers ─────────────────────────────────────────────────────
def resample(points: list, max_pts: int = MAX_POINTS) -> list:
    if len(points) <= max_pts:
        return points
    step = len(points) // max_pts
    return points[::step]


def build_system_prompt() -> str:
    s    = STATS.get("overall", {})
    days = STATS.get("by_day", {})
    drops = STATS.get("worst_drops", [])

    best_day  = max(days.items(), key=lambda x: x[1]["avg"])[0] if days else "N/A"
    worst_day = min(days.items(), key=lambda x: x[1]["avg"])[0] if days else "N/A"

    drops_text = "\n".join(
        f"  - {d['time']} → {d['val']:,} tiendas ({d['pct']}%)"
        for d in drops
    ) or "  Ninguna"

    day_text = "\n".join(
        f"  - {day}: promedio {info['avg']:,}, uptime {info['uptime_pct']}%"
        for day, info in days.items()
    )

    return f"""Eres un asistente analitico experto en datos de disponibilidad de tiendas de Rappi.
Tienes acceso a datos de monitoreo sintetico (synthetic_monitoring_visible_stores).
Cada registro indica cuantas tiendas son visibles en la plataforma Rappi.

RESUMEN DEL DATASET:
- Total de registros: {STATS.get('total_points', 0):,}
- Periodo: {STATS.get('date_range', {}).get('start', '')} → {STATS.get('date_range', {}).get('end', '')}
- Promedio global: {s.get('avg', 0):,} tiendas
- Maximo historico: {s.get('max', 0):,} tiendas
- Minimo historico: {s.get('min', 0):,} tiendas
- Mejor dia: {best_day}
- Peor dia: {worst_day}

ESTADISTICAS POR DIA:
{day_text}

PEORES CAIDAS DETECTADAS (caida > 10% en ventana de tiempo):
{drops_text}

INSTRUCCIONES:
- Responde SIEMPRE en español.
- Se conciso, directo y util.
- Formatea numeros grandes con separadores de miles.
- Si te preguntan algo que no puedes responder con estos datos, dilo claramente.
- No inventes datos que no esten en el contexto anterior.
"""


# ── Rutas ────────────────────────────────────────────────────────
@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/status")
def get_status():
    """El frontend puede consultar este endpoint para saber si los datos ya cargaron."""
    return jsonify({"ready": DATA_READY, "points": len(RAW_POINTS)})


@app.route("/api/data")
def get_data():
    start = request.args.get("start")
    end   = request.args.get("end")
    pts   = RAW_POINTS
    if start:
        pts = [p for p in pts if p["t"] >= start]
    if end:
        pts = [p for p in pts if p["t"] <= end]
    return jsonify(resample(pts))


@app.route("/api/stats")
def get_stats():
    return jsonify(STATS)


@app.route("/api/daily")
def get_daily():
    by_day = defaultdict(list)
    for p in RAW_POINTS:
        by_day[p["t"][:10]].append(p["v"])

    daily = []
    for day in sorted(by_day):
        vals     = by_day[day]
        non_zero = [v for v in vals if v > 0]
        daily.append({
            "date":       day,
            "avg":        int(sum(vals) / len(vals)),
            "min":        min(vals),
            "max":        max(vals),
            "uptime_pct": round(len(non_zero) / len(vals) * 100, 2),
            "count":      len(vals),
        })
    return jsonify(daily)


@app.route("/api/hourly")
def get_hourly():
    by_hour = defaultdict(list)
    for p in RAW_POINTS:
        by_hour[int(p["t"][11:13])].append(p["v"])

    hourly = [
        {
            "hour":  h,
            "label": f"{h:02d}:00",
            "avg":   int(sum(by_hour.get(h, [0])) / len(by_hour.get(h, [0]))),
        }
        for h in range(24)
    ]
    return jsonify(hourly)


@app.route("/api/chat", methods=["POST"])
def chat():
    body     = request.get_json(silent=True) or {}
    messages = body.get("messages", [])

    if not messages:
        return jsonify({"error": "No hay mensajes"}), 400

    ollama_messages = [
        {"role": "system", "content": build_system_prompt()}
    ] + messages

    try:
        resp = requests.post(
            OLLAMA_URL,
            json={"model": OLLAMA_MODEL, "messages": ollama_messages, "stream": False},
            timeout=60,
        )
        resp.raise_for_status()
        reply = resp.json()["message"]["content"]
        return jsonify({"response": reply})

    except requests.exceptions.ConnectionError:
        return jsonify({
            "error": "No se puede conectar a Ollama. ¿Está corriendo? Ejecuta: ollama serve"
        }), 503
    except requests.exceptions.Timeout:
        return jsonify({"error": "Ollama tardó demasiado. Intenta de nuevo."}), 504
    except Exception as e:
        return jsonify({"error": str(e)}), 500


# ── Arranque ─────────────────────────────────────────────────────
if __name__ == "__main__":
    print("\n" + "=" * 50)
    print("  🚀 Rappi Dashboard")
    print("  http://localhost:5000")
    print("=" * 50 + "\n")
    app.run(debug=True, port=5000)