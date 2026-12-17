#!/usr/bin/env python3
"""Importa notificações positivas do SIVEP-Malária por município provável de infecção.

A fonte processada contém microdados obtidos por LAI e publicados no Zenodo.
Somente agregados municipais são enviados ao Supabase. O SIVEP-Malária não
representa sozinho toda a vigilância nacional (SINAN/e-SUS também são usados).
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter

import pandas as pd

BASE_RECORD = "https://zenodo.org/records/20628479/files/sivep_malaria_{year}.parquet?download=1"
PRELIM_RECORD = "https://zenodo.org/records/20706949/files/sivep_malaria_{year}.parquet?download=1"
SOURCE_NAME = "SIVEP-Malária — notificações positivas por município provável de infecção"
IBGE_URL = "https://servicodados.ibge.gov.br/api/v1/localidades/municipios"
FINAL_THROUGH = 2024

POSITIVE_RESULTS = {
    "Falciparum", "F+Fg", "Vivax", "F+V", "V+Fg", "Fg", "Malariae",
    "F+M", "Ovale", "Nao falciparum",
}
NON_LVC_LABEL = "Notificacao nao e de LVC"


def load_env():
    values = {}
    if os.path.exists(".env.local"):
        with open(".env.local", encoding="utf-8") as file:
            for line in file:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, value = line.split("=", 1)
                values[key.strip()] = value.strip().strip('"').strip("'")
    values.update({
        key: value for key, value in os.environ.items()
        if key in ("VITE_SUPABASE_URL", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY")
    })
    return values


def request_json(url, headers=None, timeout=180):
    req = urllib.request.Request(
        url,
        headers=headers or {"User-Agent": "DadosSaudeBrasil/1.0"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as response:
        raw = response.read()
        return json.loads(raw) if raw else None


def supabase_request(base, key, path, payload=None, method="GET", prefer=None):
    headers = {
        "apikey": key,
        "Authorization": "Bearer " + key,
        "Content-Type": "application/json",
    }
    if prefer:
        headers["Prefer"] = prefer
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(
        base.rstrip("/") + "/rest/v1/" + path,
        data=data,
        headers=headers,
        method=method,
    )
    try:
        with urllib.request.urlopen(req, timeout=180) as response:
            raw = response.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", "replace")
        raise RuntimeError(f"Supabase HTTP {error.code}: {detail}") from error


def batches(items, size=250):
    for index in range(0, len(items), size):
        yield items[index:index + size]


def download_parquet(year):
    template = BASE_RECORD if year <= FINAL_THROUGH else PRELIM_RECORD
    url = template.format(year=year)
    last_error = None
    for attempt in range(1, 4):
        path = None
        try:
            print(f"Baixando microdados SIVEP-Malária de {year}...", flush=True)
            request = urllib.request.Request(
                url, headers={"User-Agent": "DadosSaudeBrasil/1.0"}
            )
            with urllib.request.urlopen(request, timeout=600) as response:
                with tempfile.NamedTemporaryFile(
                    prefix=f"sivep_malaria_{year}_", suffix=".parquet", delete=False
                ) as temp:
                    path = temp.name
                    while True:
                        chunk = response.read(1024 * 1024)
                        if not chunk:
                            break
                        temp.write(chunk)
            if os.path.getsize(path) < 100_000:
                raise RuntimeError(f"Arquivo Parquet de {year} vazio ou incompleto.")
            return path, url
        except Exception as error:
            last_error = error
            if path and os.path.exists(path):
                os.unlink(path)
            if attempt < 3:
                wait = attempt * 15
                print(f"  Falha no download ({attempt}/3): {error}. Nova tentativa em {wait}s.")
                time.sleep(wait)
    raise RuntimeError(f"Não foi possível baixar o arquivo de {year}: {last_error}")


def normalize_ibge_code(value):
    if pd.isna(value):
        return None
    digits = re.sub(r"\D", "", str(value).split(".")[0])
    if len(digits) not in (6, 7):
        return None
    # O SIVEP pode trazer código municipal com 6 dígitos (prefixo IBGE)
    # ou o código completo de 7 dígitos. Não completar prefixos com zero.
    return digits


def read_year(year):
    path, url = download_parquet(year)
    try:
        frame = pd.read_parquet(path)
        frame.columns = [str(column).strip().lower() for column in frame.columns]
        required = {
            "notification_year", "mun_infe_code", "id_lvc", "res_exam"
        }
        missing = required - set(frame.columns)
        if missing:
            raise RuntimeError(
                f"{year}: colunas esperadas ausentes no Parquet: {', '.join(sorted(missing))}. "
                "Nenhum registro desse ano será importado."
            )

        frame["notification_year"] = pd.to_numeric(
            frame["notification_year"], errors="coerce"
        )
        frame = frame[frame["notification_year"] == year].copy()
        frame["id_lvc"] = frame["id_lvc"].astype("string").str.strip()
        frame["res_exam"] = frame["res_exam"].astype("string").str.strip()

        # A metodologia do Ministério da Saúde exclui LVC (ID_LVC=1).
        # Aqui contamos notificações com exame positivo e não-LVC.
        eligible = frame[
            (frame["id_lvc"] == NON_LVC_LABEL)
            & (frame["res_exam"].isin(POSITIVE_RESULTS))
        ].copy()
        eligible["ibge_code"] = eligible["mun_infe_code"].map(normalize_ibge_code)
        eligible = eligible[eligible["ibge_code"].notna()]
        counts = Counter(eligible["ibge_code"].tolist())

        if not counts:
            raise RuntimeError(
                f"{year}: nenhum registro positivo com município provável de infecção válido. "
                "A importação foi interrompida para evitar gravar um ano vazio."
            )
        print(
            f"  {len(frame):,} notificações no arquivo; "
            f"{sum(counts.values()):,} notificações positivas agregadas em "
            f"{len(counts):,} municípios."
        )
        return counts, url
    finally:
        if os.path.exists(path):
            os.unlink(path)


def get_area_ids(base, key):
    areas = []
    page_size = 1000
    for offset in range(0, 10000, page_size):
        page = supabase_request(
            base, key,
            "geographic_areas?select=id,ibge_code,area_type"
            "&area_type=eq.municipality&order=ibge_code.asc"
            f"&limit={page_size}&offset={offset}"
        ) or []
        areas.extend(page)
        if len(page) < page_size:
            break
    ids = {}
    for row in areas:
        code = str(row["ibge_code"])
        ids[code] = row["id"]
        if len(code) == 7:
            ids.setdefault(code[:6], row["id"])
    if len([code for code in ids if len(code) == 7]) < 5000:
        raise RuntimeError(
            f"Consulta incompleta de municípios no Supabase: somente {len(ids)} IDs."
        )
    return ids


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--start-year", type=int, default=2010)
    parser.add_argument("--end-year", type=int, default=2026)
    args = parser.parse_args()
    if args.start_year < 2010 or args.end_year > 2026 or args.start_year > args.end_year:
        parser.error("Informe um intervalo válido entre 2010 e 2026.")

    env = load_env()
    base = env.get("VITE_SUPABASE_URL") or env.get("SUPABASE_URL")
    key = env.get("SUPABASE_SERVICE_ROLE_KEY")
    if not base or not key:
        raise SystemExit(
            "Configure SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY nos secrets do GitHub. "
            "Nunca compartilhe nem versione a service role key."
        )

    # Baixa e valida todos os anos antes de iniciar qualquer gravação no banco.
    totals = Counter()
    file_urls = {}
    for year in range(args.start_year, args.end_year + 1):
        year_counts, file_urls[year] = read_year(year)
        totals.update({(code, year): value for code, value in year_counts.items()})

    if not totals:
        raise RuntimeError("Nenhum registro elegível encontrado. Nenhum dado foi enviado.")

    diseases = supabase_request(
        base, key, "diseases?select=id,slug&slug=eq.malaria"
    )
    if not diseases:
        raise RuntimeError("A doença malária não foi encontrada na tabela diseases.")
    disease_id = diseases[0]["id"]

    source_filter = urllib.parse.quote(SOURCE_NAME, safe="")
    sources = supabase_request(
        base, key, "data_sources?select=id,name&name=eq." + source_filter
    )
    if sources:
        source_id = sources[0]["id"]
    else:
        created = supabase_request(base, key, "data_sources", {
            "name": SOURCE_NAME,
            "organization": "SIVEP-Malária / Ministério da Saúde; dados obtidos via LAI e processados por Raphael Saldanha (Fiocruz)",
            "url": (
                "https://zenodo.org/records/20628479"
                " | https://zenodo.org/records/20706949"
                " | https://rfsaldanha.github.io/data-projects/sivep-malaria.html"
            ),
            "methodology": (
                "Agregação de notificações positivas do SIVEP-Malária por ano de notificação "
                "e município provável de infecção (MUN_INFE). Inclui somente registros não-LVC "
                "(ID_LVC=2) com resultado de exame positivo. Os arquivos processados foram "
                "obtidos por LAI e publicados no Zenodo. Esta importação cobre exclusivamente "
                "o SIVEP-Malária; não inclui SINAN da região extra-amazônica nem e-SUS VS do "
                "Espírito Santo. Portanto, não representa uma série nacional completa. "
                "Os valores são notificações/exames positivos e não necessariamente pessoas únicas."
            )
        }, "POST", "return=representation")
        source_id = created[0]["id"]

    area_ids = get_area_ids(base, key)
    records = []
    unmapped = 0
    for (code, year), value in sorted(totals.items(), key=lambda item: (item[0][1], item[0][0])):
        area_id = area_ids.get(code)
        if not area_id:
            unmapped += 1
            continue
        records.append({
            "disease_id": disease_id,
            "geographic_area_id": area_id,
            "source_id": source_id,
            "reference_year": year,
            "reference_period": "annual",
            "metric": "cases",
            "case_definition": (
                "Notificações positivas do SIVEP-Malária, não-LVC, por ano de notificação "
                "e município provável de infecção; não equivale necessariamente a pessoas únicas."
            ),
            "value": value,
            "data_status": "final" if year <= FINAL_THROUGH else "preliminary",
            "notes": (
                f"Arquivo: {os.path.basename(file_urls[year])}. "
                "Cobertura exclusiva do SIVEP-Malária; não inclui SINAN extra-amazônico "
                "nem e-SUS VS do Espírito Santo. Não interpretar como total nacional completo."
            ),
        })

    if not records:
        raise RuntimeError("Nenhum registro foi associado aos municípios do Supabase.")
    print(
        f"Enviando {len(records):,} agregados município/ano; "
        f"{unmapped:,} combinações sem município cadastrado foram ignoradas."
    )
    for batch in batches(records):
        supabase_request(
            base, key,
            "epidemiological_records?on_conflict=disease_id,geographic_area_id,reference_year,reference_period,metric",
            batch, "POST", "resolution=merge-duplicates,return=minimal"
        )

    print(f"Concluído: {len(records):,} agregados municipais de malária enviados.")
    print("2010–2024: publicação final; 2025–2026: dados preliminares.")
    print("Atenção: esta carga contém somente SIVEP-Malária, não a vigilância nacional completa.")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("ERRO:", exc, file=sys.stderr)
        sys.exit(1)
