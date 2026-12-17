-- Configuração da camada municipal de dengue.
-- Esta configuração já foi aplicada ao projeto Supabase de produção.
-- Reaplicável: cria índice idempotente e registra a fonte apenas se ainda não existir.

create unique index if not exists epidemiological_records_geo_year_metric_uq
on public.epidemiological_records
(disease_id, geographic_area_id, reference_year, reference_period, metric);

insert into public.data_sources (name, organization, url, methodology)
select
  'SINAN/Dengue — microdados municipais de residência',
  'Ministério da Saúde / SVSA / SINAN',
  'https://dadosabertos.saude.gov.br/dataset/arboviroses-dengue',
  'Agregação dos microdados públicos por município de residência (ID_MN_RESI) e ano dos primeiros sintomas (DT_SIN_PRI). Casos prováveis: notificações não descartadas (CLASSI_FIN diferente de 5), excluídas duplicidades marcadas (NDUPLIC_N = 2) e classificações de chikungunya (13). Não somar aos totais estaduais ou nacionais de outras séries.'
where not exists (
  select 1 from public.data_sources
  where name = 'SINAN/Dengue — microdados municipais de residência'
);
