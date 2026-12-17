#!/usr/bin/env python3
"""Agrega notificações não descartadas de chikungunya do SINAN por município de residência.

Fonte: microdados DBC oficiais CHIKBR do FTP DATASUS.
A série começa em 2014. 2026 é preliminar; anos anteriores são finais.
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
FTP_BASE = "https://ftp.datasus.gov.br/dissemin/publicos/SINAN/DADOS"
SOURCE_NAME = "SINAN — Chikungunya (CHIKBR, notificações não descartadas por residência municipal)"
DATASUS_PAGE = "https://datasus.saude.gov.br/acesso-a-informacao/doencas-e-agravos-de-notificacao-de-2007-em-diante-sinan/"
UF_CODES = {
    "RO":"11","AC":"12","AM":"13","RR":"14","PA":"15","AP":"16","TO":"17",
    "MA":"21","PI":"22","CE":"23","RN":"24","PB":"25","PE":"26","AL":"27","SE":"28","BA":"29",
    "MG":"31","ES":"32","RJ":"33","SP":"35","PR":"41","SC":"42","RS":"43",
    "MS":"50","MT":"51","GO":"52","DF":"53",
}

def load_env():
    values = {}
    if os.path.exists(".env.local"):
        with open(".env.local", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    k, v = line.split("=", 1)
                    values[k.strip()] = v.strip().strip('"').strip("'")
    values.update({k:v for k,v in os.environ.items()
                   if k in ("VITE_SUPABASE_URL","SUPABASE_URL","SUPABASE_SERVICE_ROLE_KEY")})
    return values

def supabase_request(base, key, path, payload=None, method="GET", prefer=None):
    headers = {"apikey":key,"Authorization":"Bearer "+key,"Content-Type":"application/json"}
    if prefer:
        headers["Prefer"] = prefer
    data = json.dumps(payload, ensure_ascii=False).encode() if payload is not None else None
    req = urllib.request.Request(base.rstrip("/")+"/rest/v1/"+path,data=data,headers=headers,method=method)
    try:
        with urllib.request.urlopen(req,timeout=180) as response:
            raw=response.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"Supabase HTTP {e.code}: {e.read().decode('utf-8','replace')}") from e

def batches(items,size=250):
    for i in range(0,len(items),size):
        yield items[i:i+size]

def fetch_municipalities():
    print("Consultando municípios na API oficial do IBGE...",flush=True)
    req=urllib.request.Request(IBGE_URL,headers={"User-Agent":"DadosSaudeBrasil/1.0"})
    with urllib.request.urlopen(req,timeout=180) as r:
        rows=json.loads(r.read().decode())
    lookup={}
    for item in rows:
        ri=item.get("regiao-imediata") or {}
        inter=ri.get("regiao-intermediaria") or {}
        uf=inter.get("UF")
        if not uf:
            micro=item.get("microrregiao") or {}
            uf=(micro.get("mesorregiao") or {}).get("UF")
        sigla=(uf or {}).get("sigla")
        if sigla in UF_CODES:
            code=str(item["id"]).zfill(7)
            lookup[code[:6]]=(code,sigla,UF_CODES[sigla])
    if len(lookup)<5000:
        raise RuntimeError(f"IBGE retornou apenas {len(lookup)} municípios.")
    return lookup

def clean(value):
    if value is None:
        return ""
    try:
        if pd.isna(value):
            return ""
    except (TypeError,ValueError):
        pass
    s=str(value).strip()
    if s.lower() in ("nan","none","nat"):
        return ""
    if re.fullmatch(r"\d+\.0",s):
        s=s[:-2]
    return s

def year_from_date(value):
    s=clean(value)
    digits=re.sub(r"\D","",s)
    if len(digits)==8:
        # SINAN stores dates as YYYYMMDD.
        y=int(digits[:4]) if digits[:2] in ("19","20") else int(digits[4:])
        return y if 2014<=y<=2026 else None
    m=re.search(r"(?:19|20)\d{2}",s)
    if m:
        y=int(m.group())
        return y if 2014<=y<=2026 else None
    return None

def download_year(year):
    folder="FINAIS" if year<=2025 else "PRELIM"
    filename=f"CHIKBR{str(year)[-2:]}.dbc"
    url=f"{FTP_BASE}/{folder}/{filename}"
    last=None
    for attempt in range(1,6):
        path=None
        try:
            with tempfile.NamedTemporaryFile(prefix=f"chik_{year}_",suffix=".dbc",delete=False) as tmp:
                path=tmp.name
                req=urllib.request.Request(url,headers={"User-Agent":"DadosSaudeBrasil/1.0"})
                with urllib.request.urlopen(req,timeout=600) as response:
                    while True:
                        chunk=response.read(1024*1024)
                        if not chunk: break
                        tmp.write(chunk)
            if os.path.getsize(path)<1000:
                raise RuntimeError(f"{filename} está vazio ou incompleto.")
            return path,url,folder
        except (urllib.error.URLError,TimeoutError,ConnectionError) as e:
            last=e
            if path and os.path.exists(path): os.unlink(path)
            if attempt<5:
                wait=min(30*attempt,120)
                print(f"  Falha ao baixar {filename} ({attempt}/5): {e}. Tentando em {wait}s.",flush=True)
                time.sleep(wait)
        except Exception:
            if path and os.path.exists(path): os.unlink(path)
            raise
    raise RuntimeError(f"Não foi possível baixar {filename}: {last}")

def read_year(year,municipalities,totals):
    path,url,folder=download_year(year)
    try:
        df=pyreaddbc.read_dbc(path,encoding="iso-8859-1")
        df.columns=[str(c).replace("\ufeff","").strip().upper() for c in df.columns]
        required={"DT_SIN_PRI","ID_MN_RESI","CLASSI_FIN"}
        missing=required-set(df.columns)
        if missing:
            raise RuntimeError(f"{year}: campos obrigatórios ausentes: {', '.join(sorted(missing))}")
        has_agravo="ID_AGRAVO" in df.columns
        accepted=discarded=duplicate=invalid=unmapped=0
        for row in df.to_dict("records"):
            # A partir da ficha unificada, separa chikungunya de dengue.
            if has_agravo and year>=2016:
                agravo=clean(row.get("ID_AGRAVO")).upper().replace(" ","")
                if agravo not in {"2","A92.0","A920","A92"}:
                    continue
            classification=clean(row.get("CLASSI_FIN"))
            if classification=="5":
                discarded+=1
                continue
            if classification=="13":
                pass
            elif year>=2016:
                # Não inclui fichas sem classificação final como casos confirmados;
                # mantém notificações ainda não encerradas como prováveis.
                pass
            if clean(row.get("NDUPLIC_N"))=="2":
                duplicate+=1
                continue
            y=year_from_date(row.get("DT_SIN_PRI"))
            if y is None or y!=year:
                invalid+=1
                continue
            raw=re.sub(r"\D","",clean(row.get("ID_MN_RESI")))
            if len(raw) not in (6,7):
                unmapped+=1
                continue
            mapped=municipalities.get(raw[:6])
            if not mapped:
                unmapped+=1
                continue
            ibge,uf,ufcode=mapped
            totals[("state",ufcode,y)]+=1
            totals[("municipality",ibge,y)]+=1
            accepted+=1
        if accepted==0:
            raise RuntimeError(f"{year}: nenhum registro válido após filtros; nada será gravado.")
        status="preliminary" if folder=="PRELIM" else "final"
        print(f"  {year}: {accepted:,} notificações não descartadas; {discarded:,} descartadas; "
              f"{duplicate:,} duplicidades; {invalid:,} datas inválidas; {unmapped:,} sem município.",flush=True)
        return url,status
    finally:
        if os.path.exists(path): os.unlink(path)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--start-year",type=int,default=2014)
    parser.add_argument("--end-year",type=int,default=2026)
    args=parser.parse_args()
    if args.start_year<2014 or args.end_year>2026 or args.start_year>args.end_year:
        parser.error("Informe um intervalo válido entre 2014 e 2026.")
    env=load_env()
    base=env.get("VITE_SUPABASE_URL") or env.get("SUPABASE_URL")
    key=env.get("SUPABASE_SERVICE_ROLE_KEY")
    if not base or not key:
        raise SystemExit("Configure SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY. Nunca compartilhe essa chave.")
    municipalities=fetch_municipalities()
    totals=Counter()
    urls={}
    statuses={}
    for year in range(args.start_year,args.end_year+1):
        try:
            urls[year],statuses[year]=read_year(year,municipalities,totals)
        except urllib.error.HTTPError as e:
            raise RuntimeError(f"DATASUS retornou HTTP {e.code} no ano {year}.") from e
    if not totals:
        raise RuntimeError("Nenhum dado válido encontrado; banco não foi alterado.")
    diseases=supabase_request(base,key,"diseases?select=id,slug&slug=eq.chikungunya")
    if not diseases:
        raise RuntimeError("Chikungunya não está cadastrada na tabela diseases.")
    disease_id=diseases[0]["id"]
    source_q="data_sources?select=id&name=eq."+urllib.parse.quote(SOURCE_NAME,safe="")
    sources=supabase_request(base,key,source_q)
    if sources:
        source_id=sources[0]["id"]
    else:
        created=supabase_request(base,key,"data_sources",{
            "name":SOURCE_NAME,
            "organization":"Ministério da Saúde / DATASUS / SINAN",
            "url":DATASUS_PAGE+" | "+FTP_BASE,
            "methodology":(
                "Agregação local dos microdados anuais CHIKBR do SINAN por ano dos primeiros sintomas "
                "(DT_SIN_PRI) e município de residência (ID_MN_RESI). Exclui classificação final 5 "
                "(descartado) e duplicidades marcadas NDUPLIC_N=2 quando disponíveis. A partir de 2016, "
                "separa chikungunya da ficha unificada dengue/chikungunya usando ID_AGRAVO. Inclui fichas "
                "não descartadas, inclusive ainda não encerradas; portanto representa notificações/casos "
                "prováveis registrados, não somente casos confirmados nem indivíduos deduplicados."
            )
        },"POST","return=representation")
        source_id=created[0]["id"]
    areas=[]
    for offset in range(0,10000,1000):
        page=supabase_request(base,key,
            f"geographic_areas?select=id,ibge_code,area_type&area_type=in.(state,municipality)&order=ibge_code.asc&limit=1000&offset={offset}") or []
        areas.extend(page)
        if len(page)<1000: break
    area_ids={(a["area_type"],a["ibge_code"]):a["id"] for a in areas}
    if sum(1 for kind,_ in area_ids if kind=="municipality")<5000:
        raise RuntimeError("Consulta de municípios no Supabase incompleta.")
    records=[]
    for (kind,code,year),value in sorted(totals.items(),key=lambda x:(x[0][2],x[0][0],x[0][1])):
        area_id=area_ids.get((kind,code))
        if not area_id: continue
        records.append({
            "disease_id":disease_id,"geographic_area_id":area_id,"source_id":source_id,
            "reference_year":year,"reference_period":"annual","metric":"cases",
            "case_definition":"Notificações SINAN de chikungunya não descartadas, por ano dos primeiros sintomas e município de residência; inclui fichas não encerradas.",
            "value":value,"data_status":statuses[year],
            "notes":f"Agregado do arquivo oficial {os.path.basename(urls[year])}. Notificações não equivalem exclusivamente a casos confirmados."
        })
    if not records:
        raise RuntimeError("Nenhum agregado encontrou área correspondente no Supabase.")
    print(f"Enviando {len(records):,} agregados municipais/estaduais...",flush=True)
    for batch in batches(records):
        supabase_request(base,key,
            "epidemiological_records?on_conflict=disease_id,geographic_area_id,reference_year,reference_period,metric",
            batch,"POST","resolution=merge-duplicates,return=minimal")
    print(f"Concluído: {len(records):,} agregados de chikungunya.")
    print("2014–2025: arquivos finais; 2026: preliminar. Métrica: notificações não descartadas.")

if __name__=="__main__":
    try: main()
    except Exception as exc:
        print("ERRO:",exc,file=sys.stderr)
        sys.exit(1)
