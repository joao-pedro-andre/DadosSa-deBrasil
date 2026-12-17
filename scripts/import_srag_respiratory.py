#!/usr/bin/env python3
"""Importa SRAG por influenza (2010–2026) e COVID-19 (2020–2026).

Agrega os microdados oficiais localmente por ano de início dos sintomas,
Brasil, UF e município de residência. Envia ao Supabase somente totais agregados.
Nunca coloque a service_role key no frontend ou no Git.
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
DATASET_URL = "https://dadosabertos.saude.gov.br/dataset/srag-2019-a-2026"
OLD_URLS = {
    **{year: f"https://d26692udehoye.cloudfront.net/SRAG/2009-2012/INFLUD{str(year)[-2:]}.csv" for year in range(2010, 2013)},
    **{year: f"https://d26692udehoye.cloudfront.net/SRAG/2013-2018/INFLUD{str(year)[-2:]}.csv" for year in range(2013, 2019)},
}
UF_CODES = {
    "RO":"11","AC":"12","AM":"13","RR":"14","PA":"15","AP":"16","TO":"17",
    "MA":"21","PI":"22","CE":"23","RN":"24","PB":"25","PE":"26","AL":"27","SE":"28","BA":"29",
    "MG":"31","ES":"32","RJ":"33","SP":"35","PR":"41","SC":"42","RS":"43",
    "MS":"50","MT":"51","GO":"52","DF":"53",
}
STATE_SOURCE = "Ministério da Saúde / SVSA / SIVEP-Gripe e SINAN Influenza Web"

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

def request_json(url, headers=None, timeout=180):
    req = urllib.request.Request(url, headers=headers or {"User-Agent":"DadosSaudeBrasil/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as response:
        return json.loads(response.read().decode("utf-8"))

def supabase_request(base, key, path, payload=None, method="GET", prefer=None):
    headers = {"apikey":key,"Authorization":"Bearer "+key,"Content-Type":"application/json"}
    if prefer:
        headers["Prefer"] = prefer
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(base.rstrip("/")+"/rest/v1/"+path,data=data,headers=headers,method=method)
    try:
        with urllib.request.urlopen(req,timeout=180) as response:
            raw=response.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as error:
        detail=error.read().decode("utf-8","replace")
        raise RuntimeError(f"Supabase HTTP {error.code}: {detail}") from error

def batches(items,size=250):
    for i in range(0,len(items),size):
        yield items[i:i+size]

def fetch_ibge():
    print("Consultando municípios e UFs no IBGE...")
    rows=request_json(IBGE_URL,{"Accept":"application/json","User-Agent":"DadosSaudeBrasil/1.0"})
    municipalities={}
    for item in rows:
        try:
            uf=item["microrregiao"]["mesorregiao"]["UF"]["sigla"]
            code=str(item["id"]).zfill(7)
            if uf in UF_CODES:
                municipalities[code[:6]]=(code,UF_CODES[uf])
        except (TypeError,KeyError):
            continue
    if len(municipalities)<5000:
        raise RuntimeError(f"Resposta inesperada do IBGE: somente {len(municipalities)} municípios válidos.")
    return municipalities

def annual_sivep_urls(start_year,end_year):
    """Descobre URLs CSV anuais no catálogo oficial OpenDataSUS."""
    print("Consultando o catálogo oficial OpenDataSUS para os arquivos SIVEP-Gripe...")
    # A API CKAN pública retorna 404; o portal publica os metadados no JSON da página.
    request=urllib.request.Request(DATASET_URL,headers={"User-Agent":"Mozilla/5.0 DadosSaudeBrasil/1.0"})
    with urllib.request.urlopen(request,timeout=180) as response:
        page=response.read().decode("utf-8","replace")
    metadata_match=re.search(
        r'<script[^>]*id=["\\']__NEXT_DATA__["\\'][^>]*>(.*?)</script>',
        page,
        re.DOTALL
    )
    if not metadata_match:
        raise RuntimeError("A página oficial SRAG não apresentou os metadados esperados (__NEXT_DATA__).")
    try:
        page_data=json.loads(metadata_match.group(1))
        package=page_data["props"]["pageProps"]
    except (json.JSONDecodeError,KeyError,TypeError) as error:
        raise RuntimeError("Não foi possível interpretar os metadados da página oficial SRAG.") from error
    resources=package.get("resources",[])
    if not isinstance(resources,list) or not resources:
        raise RuntimeError("A página oficial SRAG não retornou a lista de arquivos.")
    result={}
    for year in range(max(2019,start_year),end_year+1):
        candidates=[]
        for resource in resources:
            name=str(resource.get("name",""))
            fmt=str(resource.get("format","")).lower()
            url=resource.get("url")
            if str(year) not in name or fmt != "csv" or not url or not re.match(rf"^\s*{year}\b", name):
                continue
            if not re.search(rf"(?<!\d){year}(?!\d)",name):
                continue
            if "dicion" in name.lower() or "ficha" in name.lower():
                continue
            candidates.append(resource)
        if not candidates:
            raise RuntimeError(f"O catálogo OpenDataSUS não retornou um CSV anual para {year}. Nenhum dado foi enviado.")
        candidates.sort(key=lambda r:(str(r.get("last_modified") or r.get("metadata_modified") or ""),str(r.get("name",""))))
        result[year]=candidates[-1]["url"]
    return result

def download_to_temp(url,year):
    print(f"Baixando microdados SRAG {year}...")
    request=urllib.request.Request(url,headers={"User-Agent":"DadosSaudeBrasil/1.0"})
    temp=tempfile.NamedTemporaryFile(prefix=f"srag_{year}_",suffix=".dat",delete=False)
    path=temp.name
    try:
        with temp, urllib.request.urlopen(request,timeout=600) as response:
            while True:
                chunk=response.read(1024*1024)
                if not chunk:
                    break
                temp.write(chunk)
        if Path(path).stat().st_size < 1000:
            raise RuntimeError(f"Arquivo de {year} muito pequeno ou vazio.")
        return path
    except Exception:
        Path(path).unlink(missing_ok=True)
        raise

def open_csv(path):
    if zipfile.is_zipfile(path):
        archive=zipfile.ZipFile(path)
        candidates=[n for n in archive.namelist() if n.lower().endswith(".csv")]
        if not candidates:
            archive.close()
            raise RuntimeError("Arquivo ZIP sem CSV.")
        member=max(candidates,key=lambda n:archive.getinfo(n).file_size)
        binary=archive.open(member)
        return archive,io.TextIOWrapper(binary,encoding="latin-1",newline="")
    return None,open(path,"r",encoding="latin-1",newline="")

def clean(value):
    return str(value or "").strip().strip('"').strip()

def parse_year(value):
    value=clean(value)
    digits=re.sub(r"\D","",value)
    if len(digits)>=8:
        if digits[:4].startswith(("19","20")):
            year=int(digits[:4])
            if 1900<=year<=2100:
                return year
        if digits[-4:].startswith(("19","20")):
            year=int(digits[-4:])
            if 1900<=year<=2100:
                return year
    match=re.match(r"^(19|20)\d{2}",value)
    return int(match.group(0)) if match else None

def get_field(row,*names):
    for name in names:
        value=row.get(name)
        if value is not None and clean(value):
            return clean(value)
    return ""

def read_annual_file(year,url,municipalities,totals,files_used):
    path=download_to_temp(url,year)
    try:
        archive,text=open_csv(path)
        try:
            first=text.readline()
            delimiter=";" if first.count(";")>=first.count(",") else ","
            text.seek(0)
            reader=csv.DictReader(text,delimiter=delimiter)
            if not reader.fieldnames:
                raise RuntimeError(f"CSV de {year} sem cabeçalho.")
            reader.fieldnames=[clean(n).replace("\ufeff","").upper() for n in reader.fieldnames]
            fields=set(reader.fieldnames)
            required={"CLASSI_FIN","EVOLUCAO","DT_SIN_PRI"}
            missing=required-fields
            if missing:
                raise RuntimeError(f"CSV de {year} sem colunas obrigatórias: {', '.join(sorted(missing))}")
            if not ({"CO_MUN_RES","ID_MN_RESI"} & fields):
                raise RuntimeError(f"CSV de {year} não possui município de residência (CO_MUN_RES/ID_MN_RESI).")
            count=0
            classified=0
            for row in reader:
                onset=parse_year(get_field(row,"DT_SIN_PRI"))
                if onset is None or not (2010<=onset<=2026):
                    continue
                classification=get_field(row,"CLASSI_FIN")
                if classification not in ("1","5"):
                    continue
                slug="influenza" if classification=="1" else "covid-19"
                if slug=="covid-19" and onset<2020:
                    continue
                if slug=="influenza" and onset<2010:
                    continue
                count+=1
                classified+=1
                evolution=get_field(row,"EVOLUCAO")
                mun_raw=re.sub(r"\D","",get_field(row,"CO_MUN_RES","ID_MN_RESI"))
                mun_key=mun_raw[:6] if len(mun_raw)==7 else mun_raw
                mapped=municipalities.get(mun_key) if len(mun_key)==6 else None
                # Totais nacionais incluem todos os registros classificados, inclusive residência ausente.
                totals[(slug,"country","BR",onset,"cases")]+=1
                if evolution=="2":
                    totals[(slug,"country","BR",onset,"deaths")]+=1
                if mapped:
                    ibge_code,state_code=mapped
                    totals[(slug,"state",state_code,onset,"cases")]+=1
                    totals[(slug,"municipality",ibge_code,onset,"cases")]+=1
                    if evolution=="2":
                        totals[(slug,"state",state_code,onset,"deaths")]+=1
                        totals[(slug,"municipality",ibge_code,onset,"deaths")]+=1
            print(f"  {classified:,} notificações classificadas como influenza/COVID-19.")
            files_used[year]=Path(url).name or url
        finally:
            text.close()
            if archive:
                archive.close()
    finally:
        Path(path).unlink(missing_ok=True)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--start-year",type=int,default=2010)
    parser.add_argument("--end-year",type=int,default=2026)
    args=parser.parse_args()
    if args.start_year<2010 or args.end_year>2026 or args.start_year>args.end_year:
        parser.error("Informe um intervalo válido entre 2010 e 2026.")
    env=load_env()
    base=env.get("VITE_SUPABASE_URL")
    key=env.get("SUPABASE_SERVICE_ROLE_KEY")
    if not base or not key:
        raise SystemExit("Configure VITE_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY em .env.local. Nunca compartilhe essa chave.")
    municipalities=fetch_ibge()
    urls={year:url for year,url in OLD_URLS.items() if args.start_year<=year<=min(args.end_year,2018)}
    urls.update(annual_sivep_urls(args.start_year,args.end_year))
    totals=Counter()
    files_used={}
    # Todos os arquivos são validados e processados antes de qualquer escrita no banco.
    for year in range(args.start_year,args.end_year+1):
        url=urls.get(year)
        if not url:
            raise RuntimeError(f"Não foi localizada uma fonte oficial para {year}. Nenhum dado foi enviado.")
        read_annual_file(year,url,municipalities,totals,files_used)
    if not totals:
        raise RuntimeError("Nenhum registro elegível encontrado. Nenhum dado foi enviado.")

    print("Consultando doenças e áreas geográficas no Supabase...")
    diseases=supabase_request(base,key,"diseases?select=id,slug&slug=in.(influenza,covid-19)")
    disease_ids={row["slug"]:row["id"] for row in diseases}
    if not {"influenza","covid-19"}.issubset(disease_ids):
        raise RuntimeError("As doenças influenza e covid-19 precisam existir na tabela diseases.")
    areas=[]
    for offset in range(0,10000,1000):
        page=supabase_request(base,key,f"geographic_areas?select=id,ibge_code,area_type&limit=1000&offset={offset}") or []
        areas.extend(page)
        if len(page)<1000:
            break
    area_ids={(row["area_type"],row["ibge_code"]):row["id"] for row in areas}
    for slug in ("influenza","covid-19"):
        if not any(key[0]==slug for key in totals):
            continue
        source_name=("SINAN Influenza Web / SIVEP-Gripe — SRAG por influenza (2010–2026)"
                     if slug=="influenza" else "SIVEP-Gripe — SRAG por COVID-19 (2020–2026)")
        source_url=("https://dadosabertos.saude.gov.br/dataset/srag-2009-2012; https://dadosabertos.saude.gov.br/dataset/srag-2013-2018; https://dadosabertos.saude.gov.br/dataset/srag-2019-a-2026"
                    if slug=="influenza" else "https://dadosabertos.saude.gov.br/dataset/srag-2019-a-2026")
        methodology=("Agregação dos microdados oficiais de SRAG por ano dos primeiros sintomas (DT_SIN_PRI), município de residência (CO_MUN_RES/ID_MN_RESI), UF e Brasil. CLASSI_FIN=1 (SRAG por influenza); hospitalizações são notificações classificadas como SRAG por influenza; óbitos consideram somente EVOLUCAO=2. Mudança de sistema: SINAN Influenza Web até 2018; SIVEP-Gripe desde 2019. A série representa SRAG hospitalizada, não casos leves de síndrome gripal."
                    if slug=="influenza" else
                    "Agregação dos microdados oficiais SIVEP-Gripe por ano dos primeiros sintomas (DT_SIN_PRI), município de residência (CO_MUN_RES), UF e Brasil. CLASSI_FIN=5 (SRAG por COVID-19); hospitalizações são notificações classificadas como SRAG por COVID-19; óbitos consideram somente EVOLUCAO=2. A série representa SRAG hospitalizada, não todos os casos leves/moderados de COVID-19.")
        existing=supabase_request(base,key,"data_sources?select=id&name=eq."+urllib.parse.quote(source_name,safe=""))
        if existing:
            source_id=existing[0]["id"]
        else:
            created=supabase_request(base,key,"data_sources",{
                "name":source_name,"organization":STATE_SOURCE,"url":source_url,"methodology":methodology
            },"POST","return=representation")
            source_id=created[0]["id"]
        records=[]
        for (record_slug,area_type,code,year,metric),value in sorted(totals.items()):
            if record_slug!=slug or value<=0:
                continue
            area_id=area_ids.get((area_type,code))
            if not area_id:
                if area_type=="municipality":
                    continue
                raise RuntimeError(f"Área geográfica ausente no Supabase: {area_type}/{code}.")
            records.append({
                "disease_id":disease_ids[slug],"geographic_area_id":area_id,"source_id":source_id,
                "reference_year":year,"reference_period":"annual","metric":metric,
                "case_definition":("Hospitalizações por SRAG classificadas como influenza" if slug=="influenza" else "Hospitalizações por SRAG classificadas como COVID-19") if metric=="cases" else ("Óbitos por SRAG classificada como influenza (EVOLUCAO=2)" if slug=="influenza" else "Óbitos por SRAG classificada como COVID-19 (EVOLUCAO=2)"),
                "value":value,"data_status":"preliminary" if year>=2025 else "final",
                "notes":f"Agregado localmente de microdados oficiais; ano dos primeiros sintomas; residência. Arquivo de origem: {files_used.get(year,'OpenDataSUS')}. Dados municipais/estaduais são subconjuntos dos totais nacionais; não somar níveis geográficos."
            })
        print(f"Enviando {len(records):,} agregados para {slug}...")
        for batch in batches(records):
            supabase_request(base,key,"epidemiological_records?on_conflict=disease_id,geographic_area_id,reference_year,reference_period,metric",batch,"POST","resolution=merge-duplicates,return=minimal")
    print("Importação concluída. Os registros foram agregados por Brasil, UF e município.")
    print("Atenção: são dados de SRAG hospitalizada. A série de influenza muda de SINAN Influenza Web para SIVEP-Gripe em 2019; COVID-19 inicia em 2020.")
    print("2025–2026 estão marcados como preliminares; notificações oficiais podem ser revisadas.")

if __name__=="__main__":
    try:
        main()
    except Exception as exc:
        print("ERRO:",exc,file=sys.stderr)
        sys.exit(1)
