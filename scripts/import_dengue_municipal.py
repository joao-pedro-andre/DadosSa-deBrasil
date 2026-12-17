#!/usr/bin/env python3
"""Importa casos prováveis de dengue por município a partir dos microdados SINAN.

Uso:
  python scripts/import_dengue_municipal.py --start-year 2010 --end-year 2026

Requer SUPABASE_SERVICE_ROLE_KEY em .env.local (nunca versionar essa chave).
Os microdados são agregados localmente; nenhum dado individual é enviado ao Supabase.
"""
from __future__ import annotations

import argparse
import csv
import io
import json
import os
import re
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ENV_FILE = ROOT / ".env.local"
IBGE_URL = "https://servicodados.ibge.gov.br/api/v1/localidades/municipios"
SINAN_URL = "https://s3.sa-east-1.amazonaws.com/ckan.saude.gov.br/SINAN/Dengue/csv/DENGBR{yy}.csv.zip"
DISEASE_SLUG = "dengue"
SOURCE_NAME = "SINAN/Dengue — microdados municipais de residência"
UF_CODES = {
    "RO":"11","AC":"12","AM":"13","RR":"14","PA":"15","AP":"16","TO":"17",
    "MA":"21","PI":"22","CE":"23","RN":"24","PB":"25","PE":"26","AL":"27","SE":"28","BA":"29",
    "MG":"31","ES":"32","RJ":"33","SP":"35","PR":"41","SC":"42","RS":"43",
    "MS":"50","MT":"51","GO":"52","DF":"53",
}

def load_env():
    values = {}
    if ENV_FILE.exists():
        for line in ENV_FILE.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            values[key.strip()] = value.strip().strip('"').strip("'")
    values.update({k:v for k,v in os.environ.items() if k in ("VITE_SUPABASE_URL","SUPABASE_SERVICE_ROLE_KEY")})
    return values

def request_json(url, headers=None, data=None, method=None, timeout=180):
    req = urllib.request.Request(url, data=data, headers=headers or {}, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as response:
        body = response.read()
        return json.loads(body) if body else None

def supabase_request(base, key, path, payload=None, method="GET", prefer=None):
    headers = {
        "apikey": key,
        "Authorization": "Bearer " + key,
        "Content-Type": "application/json",
    }
    if prefer:
        headers["Prefer"] = prefer
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
    url = base.rstrip("/") + "/rest/v1/" + path
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=180) as response:
        raw = response.read()
        return json.loads(raw) if raw else None

def batches(items, size=400):
    for i in range(0, len(items), size):
        yield items[i:i+size]

def fetch_ibge_municipalities():
    print("Consultando a malha oficial de municípios do IBGE...")
    rows = request_json(IBGE_URL, headers={"Accept":"application/json"})
    municipalities = []
    code_lookup = {}
    for item in rows:
        # A API do IBGE pode retornar microrregiao/mesorregiao como null.
        # Usar a hierarquia atual e manter fallback para a estrutura antiga.
        regiao_imediata = item.get("regiao-imediata") or {}
        regiao_intermediaria = regiao_imediata.get("regiao-intermediaria") or {}
        uf = regiao_intermediaria.get("UF")
        if not uf:
            microrregiao = item.get("microrregiao") or {}
            mesorregiao = microrregiao.get("mesorregiao") or {}
            uf = mesorregiao.get("UF") or {}
        uf_sigla = (uf or {}).get("sigla")
        uf_code = UF_CODES.get(uf_sigla)
        if not uf_code:
            continue
        code = str(item["id"]).zfill(7)
        municipality = {
            "ibge_code": code,
            "name": item["nome"],
            "area_type": "municipality",
            "parent_ibge_code": uf_code,
            "state_uf": uf_sigla,
        }
        municipalities.append(municipality)
        code_lookup[code[:6]] = code
        code_lookup[code] = code
    if len(municipalities) < 5000:
        raise RuntimeError(f"Resposta inesperada do IBGE: somente {len(municipalities)} municípios.")
    return municipalities, code_lookup

def get_reference_ids(base, key):
    diseases = supabase_request(base, key, "diseases?select=id,slug&slug=eq." + DISEASE_SLUG)
    sources = supabase_request(base, key, "data_sources?select=id,name&name=eq." + urllib.parse.quote(SOURCE_NAME, safe=""))
    if not diseases:
        raise RuntimeError("Doença dengue não encontrada na tabela diseases.")
    if not sources:
        raise RuntimeError("Fonte SINAN municipal não encontrada. Execute a configuração SQL documentada no README.")
    return diseases[0]["id"], sources[0]["id"]

def parse_symptom_year(value):
    value = (value or "").strip()
    if not value:
        return None
    digits = re.sub(r"\D", "", value)
    if len(digits) == 8:
        if digits.startswith(("19","20")):
            return int(digits[:4])
        return int(digits[4:8])
    match = re.match(r"^(\d{1,2})/(\d{1,2})/(\d{4})$", value)
    if match:
        return int(match.group(3))
    match = re.match(r"^(\d{4})-\d{2}-\d{2}$", value)
    return int(match.group(1)) if match else None

def read_year_file(year, code_lookup, start_year, end_year):
    yy = str(year)[-2:]
    url = SINAN_URL.format(yy=yy)
    print(f"Baixando SINAN dengue {year}: {url}")
    request = urllib.request.Request(url, headers={"User-Agent":"DadosSaudeBrasil/1.0"})
    with urllib.request.urlopen(request, timeout=300) as response:
        with tempfile.NamedTemporaryFile(suffix=".zip") as temp:
            while True:
                chunk = response.read(1024 * 1024)
                if not chunk:
                    break
                temp.write(chunk)
            temp.flush()
            with zipfile.ZipFile(temp.name) as archive:
                candidates = [n for n in archive.namelist() if n.lower().endswith(".csv")]
                if not candidates:
                    raise RuntimeError(f"Nenhum CSV encontrado no arquivo SINAN {year}.")
                entry = max(candidates, key=lambda n: archive.getinfo(n).file_size)
                with archive.open(entry) as binary:
                    text = io.TextIOWrapper(binary, encoding="latin-1", newline="")
                    first = text.readline()
                    delimiter = ";" if first.count(";") > first.count(",") else ","
                    text.seek(0)
                    reader = csv.DictReader(text, delimiter=delimiter)
                    if not reader.fieldnames:
                        raise RuntimeError("CSV sem cabeçalho.")
                    reader.fieldnames = [str(n).replace("\ufeff","").strip().upper() for n in reader.fieldnames]
                    required = {"ID_MN_RESI","DT_SIN_PRI","CLASSI_FIN"}
                    if not required.issubset(set(reader.fieldnames)):
                        raise RuntimeError("Colunas obrigatórias ausentes: " + ", ".join(sorted(required-set(reader.fieldnames))))
                    counts = Counter()
                    read_count = 0
                    skipped = 0
                    for row in reader:
                        read_count += 1
                        # Casos prováveis: suspeitos notificados, exceto descartados.
                        # CLASSI_FIN=13 identifica chikungunya na ficha unificada.
                        classification = (row.get("CLASSI_FIN") or "").strip()
                        if classification in ("5","13"):
                            continue
                        if (row.get("NDUPLIC_N") or "").strip() == "2":
                            continue
                        year_symptoms = parse_symptom_year(row.get("DT_SIN_PRI"))
                        if year_symptoms is None or not (start_year <= year_symptoms <= end_year):
                            skipped += 1
                            continue
                        raw_code = re.sub(r"\D","",row.get("ID_MN_RESI") or "")
                        if len(raw_code) not in (6,7):
                            skipped += 1
                            continue
                        code = code_lookup.get(raw_code) or code_lookup.get(raw_code[:6])
                        if not code:
                            skipped += 1
                            continue
                        counts[(code,year_symptoms)] += 1
                    print(f"  {read_count:,} notificações lidas; {sum(counts.values()):,} casos agregados; {skipped:,} linhas sem município/data válidos.")
                    return counts

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--start-year", type=int, default=2010)
    parser.add_argument("--end-year", type=int, default=2026)
    args = parser.parse_args()
    if args.start_year < 2010 or args.end_year > 2026 or args.start_year > args.end_year:
        parser.error("Informe um intervalo válido entre 2010 e 2026.")
    env = load_env()
    base = env.get("VITE_SUPABASE_URL")
    key = env.get("SUPABASE_SERVICE_ROLE_KEY")
    if not base or not key:
        raise SystemExit("Configure VITE_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY em .env.local. Não compartilhe nem versione a service role key.")
    disease_id, source_id = get_reference_ids(base,key)
    municipalities, code_lookup = fetch_ibge_municipalities()
    print(f"Registrando {len(municipalities):,} municípios no Supabase...")
    for batch in batches(municipalities):
        supabase_request(base,key,"geographic_areas?on_conflict=ibge_code",batch,"POST","resolution=merge-duplicates,return=minimal")
    # O PostgREST pode limitar respostas a 1.000 linhas mesmo quando limit=10000.
    # Paginar evita importar apenas os primeiros municípios (por código IBGE), deixando
    # estados como a Bahia sem IDs disponíveis para associar os registros epidemiológicos.
    areas = []
    page_size = 1000
    for offset in range(0, 6000, page_size):
        page = supabase_request(
            base,
            key,
            f"geographic_areas?select=id,ibge_code&area_type=eq.municipality&order=ibge_code.asc&limit={page_size}&offset={offset}"
        )
        if not page:
            break
        areas.extend(page)
        if len(page) < page_size:
            break
    area_ids = {a["ibge_code"]:a["id"] for a in areas}
    print(f"  {len(area_ids):,} municípios encontrados para vincular os registros.")
    if len(area_ids) < 5000:
        raise RuntimeError(f"Consulta de municípios incompleta: somente {len(area_ids)} IDs carregados.")
    totals = Counter()
    for year in range(args.start_year,args.end_year+1):
        try:
            totals.update(read_year_file(year,code_lookup,args.start_year,args.end_year))
        except urllib.error.HTTPError as error:
            raise RuntimeError(f"Falha ao baixar o arquivo SINAN {year}: HTTP {error.code}") from error
    records = []
    for (code,year),value in sorted(totals.items(),key=lambda x:(x[0][1],x[0][0])):
        area_id = area_ids.get(code)
        if not area_id:
            continue
        records.append({
            "disease_id": disease_id,
            "geographic_area_id": area_id,
            "source_id": source_id,
            "reference_year": year,
            "reference_period": "annual",
            "metric": "cases",
            "case_definition": "Casos prováveis de dengue por município de residência e ano dos primeiros sintomas",
            "value": value,
            "data_status": "preliminary" if year == 2026 else "final",
            "notes": "Agregado dos microdados públicos SINAN/Dengue. Exclui CLASSI_FIN=5 (descartado), CLASSI_FIN=13 (chikungunya) e NDUPLIC_N=2 (duplicidade)."
        })
    print(f"Enviando {len(records):,} agregados município/ano...")
    for batch in batches(records,250):
        supabase_request(base,key,"epidemiological_records?on_conflict=disease_id,geographic_area_id,reference_year,reference_period,metric",batch,"POST","resolution=merge-duplicates,return=minimal")
    print(f"Concluído: {len(records):,} registros municipais agregados para dengue.")
    print("Atenção: os totais municipais usam município de residência e ano dos primeiros sintomas; não some esses registros aos totais estaduais/nacionais já existentes.")

if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("ERRO:",exc,file=sys.stderr)
        sys.exit(1)
