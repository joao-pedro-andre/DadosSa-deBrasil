#!/usr/bin/env python3
"""Importa notificações de tuberculose do SINAN por UF e município.

Os microdados DBC são processados localmente. Somente totais agregados são
enviados ao Supabase. A série usa o ano do diagnóstico e município de residência.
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
import pyreaddbc

IBGE_URL = "https://servicodados.ibge.gov.br/api/v1/localidades/municipios"
DATASUS_PAGE = "https://datasus.saude.gov.br/acesso-a-informacao/casos-de-tuberculose-desde-2001-sinan/"
FTP_BASE = "https://ftp.datasus.gov.br/dissemin/publicos/SINAN/DADOS"
SOURCE_NAME = "SINAN — Tuberculose (TUBEBR, residência municipal)"
UF_CODES = {
    "RO":"11","AC":"12","AM":"13","RR":"14","PA":"15","AP":"16","TO":"17",
    "MA":"21","PI":"22","CE":"23","RN":"24","PB":"25","PE":"26","AL":"27","SE":"28","BA":"29",
    "MG":"31","ES":"32","RJ":"33","SP":"35","PR":"41","SC":"42","RS":"43",
    "MS":"50","MT":"51","GO":"52","DF":"53",
}

def load_env():
    values = {}
    for filename in (".env.local",):
        if os.path.exists(filename):
            with open(filename, encoding="utf-8") as file:
                for line in file:
                    line = line.strip()
                    if not line or line.startswith("#") or "=" not in line:
                        continue
                    key, value = line.split("=", 1)
                    values[key.strip()] = value.strip().strip('"').strip("'")
    values.update({k:v for k,v in os.environ.items()
                   if k in ("VITE_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY")})
    return values

def supabase_request(base, key, path, payload=None, method="GET", prefer=None):
    headers = {"apikey":key, "Authorization":"Bearer "+key, "Content-Type":"application/json"}
    if prefer:
        headers["Prefer"] = prefer
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(base.rstrip("/")+"/rest/v1/"+path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=180) as response:
            raw = response.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", "replace")
        raise RuntimeError(f"Supabase HTTP {error.code}: {detail}") from error

def batches(items, size=250):
    for i in range(0, len(items), size):
        yield items[i:i+size]

def fetch_ibge_municipalities():
    print("Consultando municípios e UFs na API oficial do IBGE...")
    req = urllib.request.Request(IBGE_URL, headers={"Accept":"application/json","User-Agent":"DadosSaudeBrasil/1.0"})
    with urllib.request.urlopen(req, timeout=180) as response:
        rows = json.loads(response.read().decode("utf-8"))
    municipalities = {}
    for item in rows:
        immediate = item.get("regiao-imediata") or {}
        intermediate = immediate.get("regiao-intermediaria") or {}
        uf = intermediate.get("UF")
        if not uf:
            micro = item.get("microrregiao") or {}
            meso = micro.get("mesorregiao") or {}
            uf = meso.get("UF") or {}
        sigla = (uf or {}).get("sigla")
        if sigla not in UF_CODES:
            continue
        code = str(item["id"]).zfill(7)
        municipalities[code[:6]] = (code, sigla, UF_CODES[sigla])
    if len(municipalities) < 5000:
        raise RuntimeError(f"Resposta incompleta do IBGE: {len(municipalities)} municípios válidos.")
    return municipalities

def clean(value):
    if value is None:
        return ""
    try:
        if pd.isna(value):
            return ""
    except (TypeError, ValueError):
        pass
    text = str(value).strip()
    if text.lower() in ("nan", "none", "nat"):
        return ""
    if re.fullmatch(r"\d+\.0", text):
        text = text[:-2]
    return text

def diagnosis_year(value):
    value = clean(value)
    if not value:
        return None
    match = re.search(r"(?<!\d)(?:19|20)\d{2}(?!\d)", value)
    if match:
        year = int(match.group(0))
        return year if 2010 <= year <= 2026 else None
    digits = re.sub(r"\D", "", value)
    if len(digits) == 8:
        year = int(digits[:4])
        return year if 2010 <= year <= 2026 else None
    return None

def download_dbc(year):
    folder = "FINAIS" if year <= 2019 else "PRELIM"
    filename = f"TUBEBR{str(year)[-2:]}.dbc"
    url = f"{FTP_BASE}/{folder}/{filename}"
    print(f"Baixando {filename} ({folder})...", flush=True)
    request = urllib.request.Request(url, headers={"User-Agent":"DadosSaudeBrasil/1.0"})
    last_error = None
    # O servidor DATASUS pode oscilar ou demorar a aceitar conexões.
    for attempt in range(1, 6):
        temp = tempfile.NamedTemporaryFile(prefix=f"tuberculose_{year}_", suffix=".dbc", delete=False)
        path = temp.name
        try:
            with temp, urllib.request.urlopen(request, timeout=600) as response:
                while True:
                    chunk = response.read(1024 * 1024)
                    if not chunk:
                        break
                    temp.write(chunk)
            if os.path.getsize(path) < 100_000:
                raise RuntimeError(f"Arquivo {filename} vazio ou pequeno demais.")
            return path, url, folder
        except (urllib.error.URLError, TimeoutError, ConnectionError) as error:
            last_error = error
            if os.path.exists(path):
                os.unlink(path)
            if attempt == 5:
                break
            wait = min(30 * attempt, 120)
            print(f"  Conexão com DATASUS falhou (tentativa {attempt}/5): {error}. Nova tentativa em {wait}s...", flush=True)
            time.sleep(wait)
        except Exception:
            if os.path.exists(path):
                os.unlink(path)
            raise
    raise RuntimeError(f"Não foi possível baixar {filename} após 5 tentativas: {last_error}")

def read_year(year, municipalities, totals):
    path, url, folder = download_dbc(year)
    try:
        frame = pyreaddbc.read_dbc(path, encoding="iso-8859-1")
        frame.columns = [str(column).replace("\ufeff", "").strip().upper() for column in frame.columns]
        fields = set(frame.columns)
        required = {"DT_DIAG", "ID_MN_RESI"}
        missing = required - fields
        if missing:
            raise RuntimeError(f"{year}: campos obrigatórios ausentes no TUBEBR: {', '.join(sorted(missing))}")
        duplicate_field = "NDUPLIC_N" if "NDUPLIC_N" in fields else None
        accepted = 0
        no_location = 0
        invalid_date = 0
        duplicates = 0
        for row in frame.to_dict("records"):
            if duplicate_field and clean(row.get(duplicate_field)) == "2":
                duplicates += 1
                continue
            ref_year = diagnosis_year(row.get("DT_DIAG"))
            if ref_year is None or not (2010 <= ref_year <= 2026):
                invalid_date += 1
                continue
            raw_code = re.sub(r"\D", "", clean(row.get("ID_MN_RESI")))
            if len(raw_code) not in (6, 7):
                no_location += 1
                continue
            mapped = municipalities.get(raw_code[:6])
            if not mapped:
                no_location += 1
                continue
            ibge_code, uf, uf_code = mapped
            totals[("state", uf_code, ref_year)] += 1
            totals[("municipality", ibge_code, ref_year)] += 1
            accepted += 1
        if accepted == 0:
            raise RuntimeError(f"{year}: nenhum registro municipal válido foi encontrado; importação interrompida.")
        status = "final" if folder == "FINAIS" else "preliminary"
        print(f"  {accepted:,} notificações agregadas; {duplicates:,} duplicidades excluídas; "
              f"{no_location:,} sem município válido; {invalid_date:,} sem data de diagnóstico válida.")
        return url, status
    finally:
        if os.path.exists(path):
            os.unlink(path)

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
        raise SystemExit("Configure VITE_SUPABASE_URL/SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY. Nunca compartilhe essa chave.")

    municipalities = fetch_ibge_municipalities()
    totals = Counter()
    file_urls = {}
    statuses = {}
    # Todos os anos são baixados e validados antes de qualquer gravação no banco.
    for year in range(args.start_year, args.end_year + 1):
        try:
            file_urls[year], statuses[year] = read_year(year, municipalities, totals)
        except urllib.error.HTTPError as error:
            raise RuntimeError(f"Falha ao baixar o arquivo SINAN de {year}: HTTP {error.code}") from error

    if not totals:
        raise RuntimeError("Nenhum registro elegível encontrado. Nenhum dado foi enviado.")

    diseases = supabase_request(base, key, "diseases?select=id,slug&slug=eq.tuberculose")
    if not diseases:
        raise RuntimeError("A doença tuberculose não existe na tabela diseases.")
    disease_id = diseases[0]["id"]

    source = supabase_request(base, key, "data_sources?select=id&name=eq."+urllib.parse.quote(SOURCE_NAME, safe=""))
    if source:
        source_id = source[0]["id"]
    else:
        created = supabase_request(base, key, "data_sources", {
            "name": SOURCE_NAME,
            "organization": "Ministério da Saúde / SVSA / SINAN",
            "url": DATASUS_PAGE + " | " + FTP_BASE,
            "methodology": (
                "Agregação local dos microdados anuais oficiais TUBEBR do SINAN, por ano da data do diagnóstico "
                "(DT_DIAG) e município de residência (ID_MN_RESI). Registros marcados como duplicidade "
                "(NDUPLIC_N=2) são excluídos quando esse campo está disponível. Os totais estaduais são "
                "somados a partir dos municípios com código IBGE válido. A série representa notificações "
                "registradas no SINAN, não estimativas de incidência nem contagem deduplicada de indivíduos."
            )
        }, "POST", "return=representation")
        source_id = created[0]["id"]

    areas = []
    page_size = 1000
    for offset in range(0, 10000, page_size):
        page = supabase_request(
            base, key,
            f"geographic_areas?select=id,ibge_code,area_type&area_type=in.(state,municipality)&order=ibge_code.asc&limit={page_size}&offset={offset}"
        ) or []
        areas.extend(page)
        if len(page) < page_size:
            break
    area_ids = {(row["area_type"], row["ibge_code"]):row["id"] for row in areas}
    municipality_ids = sum(1 for kind, _ in area_ids if kind == "municipality")
    if municipality_ids < 5000:
        raise RuntimeError(f"Consulta incompleta de municípios no Supabase: {municipality_ids} IDs.")

    records = []
    for (area_type, code, year), value in sorted(totals.items(), key=lambda item:(item[0][2], item[0][0], item[0][1])):
        area_id = area_ids.get((area_type, code))
        if not area_id:
            continue
        records.append({
            "disease_id": disease_id,
            "geographic_area_id": area_id,
            "source_id": source_id,
            "reference_year": year,
            "reference_period": "annual",
            "metric": "cases",
            "case_definition": "Notificações de tuberculose no SINAN, agrupadas pelo ano do diagnóstico e município de residência; duplicidades marcadas NDUPLIC_N=2 excluídas quando disponíveis.",
            "value": value,
            "data_status": statuses[year],
            "notes": (
                f"Agregado localmente do arquivo oficial {os.path.basename(file_urls[year])}. "
                "Totais estaduais são a soma dos municípios com código IBGE válido. "
                "Notificações não equivalem necessariamente a indivíduos únicos ou incidência."
            )
        })
    if not records:
        raise RuntimeError("Nenhum registro pôde ser associado às áreas geográficas do Supabase.")

    print(f"Enviando {len(records):,} agregados de tuberculose (UF e município)...")
    for batch in batches(records, 250):
        supabase_request(
            base, key,
            "epidemiological_records?on_conflict=disease_id,geographic_area_id,reference_year,reference_period,metric",
            batch, "POST", "resolution=merge-duplicates,return=minimal"
        )
    print(f"Concluído: {len(records):,} registros de tuberculose por UF e município.")
    print("Os registros nacionais existentes não foram alterados.")
    print("2010–2019: arquivos finais; 2020 em diante: arquivos preliminares do SINAN.")

if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("ERRO:", exc, file=sys.stderr)
        sys.exit(1)
