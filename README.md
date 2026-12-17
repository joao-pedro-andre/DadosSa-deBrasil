# DadosSaúde Brasil

Painel para consulta de séries históricas de vigilância epidemiológica no Brasil, com dados provenientes de fontes oficiais.

## Tecnologias

- React + TypeScript + Vite
- Supabase (PostgreSQL)
- Recharts
- Lucide React

## Desenvolvimento

Requer Node.js 20.19+ ou 22.12+.

```bash
npm install
cp .env.example .env.local
npm run dev
```

Preencha `.env.local` com a URL do projeto Supabase e a chave **publishable**. Nunca use a chave `service_role` ou uma chave secreta no navegador.

## Build

```bash
npm run build
npm run preview
```

## Dados e transparência

O painel não gera nem simula estatísticas. Os registros importados preservam a definição da métrica, a área geográfica, o ano de referência, a fonte e o status de atualização. Dados preliminares são identificados separadamente.

### Cobertura importada

| Doença | Período | Cobertura | Observação |
|---|---:|---|---|
| Dengue | 2010–2026 | Brasil e 27 UFs | Casos prováveis por Brasil e UFs; óbitos confirmados apenas no Brasil até validação da série estadual. 2026 até SE43, preliminar |
| Chikungunya | 2014–2026 | Brasil e 27 UFs | Casos prováveis e óbitos confirmados; 2026 até SE43, preliminar |
| Zika | 2015–2023 | Brasil e 27 UFs | Casos prováveis; 2023 até SE47, preliminar |
| Hanseníase | 2015–2024 | Brasil | 238.204 casos novos por ano de diagnóstico; série consolidada nacional |
| COVID-19 | 2020–2024 (SE9) | Brasil | Hospitalizações e óbitos por SRAG classificados como COVID-19; 2024 preliminar |
| Influenza | 2020–2024 (SE9) | Brasil | Hospitalizações e óbitos por SRAG classificados como Influenza; 2024 preliminar |
| Tuberculose | 2010–2024 | Brasil | Casos novos por ano de diagnóstico; dados sujeitos a revisão |
| Malária | 2021–2025 | Brasil | Casos autóctones; óbitos de 2022 a 2025 |
| Febre amarela | 2024/2025 | Brasil | 123 casos humanos confirmados no período sazonal julho/2024 a junho/2025; não é ano-calendário |

### Fontes oficiais

- Dengue: [Ministério da Saúde — série histórica de casos prováveis (2000–2026)](https://www.gov.br/saude/pt-br/assuntos/saude-de-a-a-z/d/dengue/situacao-epidemiologica/casos-provaveis-dengue-2000-2026.pdf/@@download/file) e [óbitos confirmados (2000–2026)](https://www.gov.br/saude/pt-br/assuntos/saude-de-a-a-z/d/dengue/situacao-epidemiologica/serie-historica-de-obitos-confirmados-de-dengue-2000-2026/@@download/file)
- Chikungunya: [Ministério da Saúde — série histórica de casos prováveis (2014–2026)](https://www.gov.br/saude/pt-br/assuntos/saude-de-a-a-z/c/chikungunya/situacao-epidemiologica/serie-historica-casos-provaveis-de-chikungunya-2014-2026/@@download/file) e [óbitos confirmados (2014–2026)](https://www.gov.br/saude/pt-br/assuntos/saude-de-a-a-z/c/chikungunya/situacao-epidemiologica/serie-historica-casos-de-obitos-confirmados-de-chikungunya-2014-2026/@@download/file)
- Zika: [Ministério da Saúde — série histórica de casos prováveis (2015–2023)](https://www.gov.br/saude/pt-br/assuntos/saude-de-a-a-z/z/zika-virus/situacao-epidemiologica/serie-historica-casos-provaveis-de-zika-2015-2023/@@download/file)
- Hanseníase: [Ministério da Saúde — Boletim Epidemiológico Especial, janeiro de 2026](https://www.gov.br/saude/pt-br/centrais-de-conteudo/publicacoes/boletins/epidemiologicos/especiais/2026/boletim-epidemiologico-de-hanseniase-numero-especial-jan-2026.pdf), Figura 1 (casos novos, 2015–2024).
- Tuberculose: [Ministério da Saúde — apresentação de dados epidemiológicos (Sinan/IBGE)](https://www.gov.br/saude/pt-br/centrais-de-conteudo/apresentacoes/2024/apresentacao-dados-epidemiologicos-da-tuberculose-no-brasil).
- Malária: [Ministério da Saúde — situação epidemiológica](https://www.gov.br/saude/pt-br/assuntos/saude-de-a-a-z/m/malaria/situacao-epidemiologica-da-malaria).
- Febre amarela: [Ministério da Saúde — monitoramento 2024/2025](https://www.gov.br/saude/pt-br/assuntos/noticias/2026/janeiro/vacinacao-contra-sarampo-e-febre-amarela-e-intensificada-em-locais-de-grande-circulacao-na-capital-paulista).

**Limitações conhecidas:** a série de Zika localizada termina em 2023. Na série de dengue, a soma das UFs da Região Norte em 2020 diverge do subtotal regional publicado no mesmo arquivo; os valores individuais por UF foram preservados e essa divergência está registrada na metodologia da fonte no banco. Não se deve recalcular o subtotal regional desse ano até esclarecimento oficial. Na série de óbitos de chikungunya, a soma das UFs do Sudeste em 2026 (3) diverge do subtotal regional publicado (9); a diferença foi mantida sem redistribuição.

### Atualização de COVID-19 e Influenza por microdados de SRAG

O importador `scripts/import_srag_respiratory.py` agrega localmente os microdados oficiais de SRAG e envia ao Supabase somente totais por Brasil, UF e município de residência.

- Influenza: 2010–2018 pelo SINAN Influenza Web; 2019 em diante pelo SIVEP-Gripe. A mudança de sistema é registrada na metodologia.
- COVID-19: 2020 em diante pelo SIVEP-Gripe, classificação final `CLASSI_FIN=5`.
- Influenza: classificação final `CLASSI_FIN=1`.
- Hospitalizações: notificações de SRAG com a classificação etiológica correspondente.
- Óbitos: somente registros com `EVOLUCAO=2`; óbitos por outras causas não são incluídos.
- Ano: ano dos primeiros sintomas (`DT_SIN_PRI`); geografia: município de residência.
- 2025–2026 são marcados como preliminares. Os dados oficiais podem sofrer revisões.
- As séries representam SRAG hospitalizada; não incluem todos os casos leves ou moderados.

Para executar no Windows, com Python 3.10 ou superior, configure `VITE_SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` em `.env.local` na raiz do projeto e rode:

```bash
python scripts/import_srag_respiratory.py --start-year 2010 --end-year 2026
```

O script valida e processa todos os arquivos antes de iniciar as gravações. A chave `service_role` deve permanecer apenas no arquivo local, nunca no frontend, no GitHub ou em mensagens. A reimportação usa upsert para evitar duplicar os agregados.

Fontes oficiais: [SRAG 2009–2012](https://dadosabertos.saude.gov.br/dataset/srag-2009-2012), [SRAG 2013–2018](https://dadosabertos.saude.gov.br/dataset/srag-2013-2018) e [SRAG 2019–2026](https://dadosabertos.saude.gov.br/dataset/srag-2019-a-2026).

### Mapa

A série de hanseníase foi importada apenas para Brasil (2015–2024), com 10 totais anuais de casos novos, somando 238.204 no período. Não deve ser interpretada como total de notificações nem como série estadual. COVID-19 e Influenza foram importadas como hospitalizações e óbitos por SRAG, exclusivamente nacionais, com 2024 parcial até a SE9. Essas séries não representam casos leves ou moderados sem hospitalização. Tuberculose foi importada como casos novos nacionais, não coeficientes de incidência. Malária considera apenas casos autóctones, excluindo importados. Febre amarela está representada por um único total nacional do período sazonal 2024/2025; não há série anual contínua nem detalhamento estadual importado nesta versão.

A geometria estadual usa `@svg-maps/brazil`, baseada em MapSVG, licenciada sob CC BY 4.0; a atribuição também aparece na interface.

## Doenças previstas

Dengue, chikungunya, Zika, influenza, febre amarela, COVID-19, tuberculose, hanseníase e malária.


## Detalhamento municipal — dengue

O explorador municipal usa a malha geográfica de municípios do IBGE e pode exibir uma camada coroplética de casos prováveis de dengue. A fonte epidemiológica é o SINAN/Dengue, disponível no [Portal de Dados Abertos do SUS](https://dadosabertos.saude.gov.br/dataset/arboviroses-dengue). O Ministério da Saúde informa que os microdados do SINAN são anonimizados e que o menor nível de desagregação disponibilizado é o município.

### Importação dos dados municipais

A agregação é feita localmente a partir dos arquivos anuais CSV do SINAN. O script envia ao Supabase somente totais agregados por município e ano; nenhum registro individual é enviado ou armazenado pelo painel.

1. No arquivo local `.env.local`, mantenha `VITE_SUPABASE_URL` e adicione `SUPABASE_SERVICE_ROLE_KEY` com a chave de serviço do projeto. **Não compartilhe essa chave e nunca a envie ao GitHub.** O arquivo já é ignorado pelo Git.
2. Execute na raiz do projeto:

```bash
python scripts/import_dengue_municipal.py --start-year 2010 --end-year 2026
```

3. O script consulta os códigos e nomes municipais no IBGE, baixa os arquivos anuais do SINAN, agrega os registros e faz upsert dos totais municipais no Supabase.

A configuração de banco correspondente está documentada em `supabase/manual/municipal-dengue-setup.sql` e já foi aplicada ao projeto conectado.

### Regra epidemiológica e limites

- Município considerado: **município de residência** (`ID_MN_RESI`), e não o município onde ocorreu a notificação.
- Ano: ano dos primeiros sintomas (`DT_SIN_PRI`).
- Casos prováveis: notificações não descartadas; exclui classificação final 5 (descartado), classificação 13 (chikungunya na ficha unificada) e duplicidades marcadas com `NDUPLIC_N = 2`.
- 2026 é identificado como preliminar; os anos anteriores são importados como séries anuais consolidadas.
- O mapa mostra contagens absolutas. **Não representa incidência por 100 mil habitantes**, pois ainda não foi incorporado o denominador populacional municipal por ano.
- Totais municipais não devem ser somados aos totais estaduais ou nacionais das séries já existentes: as séries são mantidas separadas por nível geográfico e definição de fonte.

A estrutura de banco usa a chave única doença + área geográfica + ano + período + métrica para permitir reimportações sem duplicar os agregados.

### Importação municipal pelo GitHub Actions (sem usar o CMD)

O repositório inclui o fluxo **Importar dados municipais** em GitHub Actions. Ele executa os importadores na nuvem e grava os agregados no Supabase.

**Configuração única (necessária):**

1. Abra o repositório no GitHub e entre em **Settings → Secrets and variables → Actions**.
2. Clique em **New repository secret** e crie:
   - `SUPABASE_URL`: URL do projeto Supabase (ex.: `https://SEU-PROJETO.supabase.co`).
   - `SUPABASE_SERVICE_ROLE_KEY`: chave secreta de serviço do projeto Supabase.
3. Nunca coloque a chave de serviço em arquivos do projeto, no frontend, em commits ou em mensagens. O GitHub Actions a recebe como segredo e só a disponibiliza durante a execução do importador.

**Como importar:**

1. No GitHub, abra a aba **Actions**.
2. Selecione **Importar dados municipais**.
3. Clique em **Run workflow**.
4. Escolha `dengue`, `respiratorias` (Influenza e COVID-19) ou `todos`.
5. Informe o ano inicial e final (entre 2010 e 2026) e confirme em **Run workflow**.
6. Abra a execução para acompanhar os logs. Um erro deixa a execução marcada como falha; uma execução concluída indica que o script terminou.

A importação municipal de dengue usa casos prováveis por município de residência. O importador respiratório usa hospitalizações e óbitos por SRAG classificados como Influenza/COVID-19, também por município de residência. Os scripts enviam somente totais agregados, fazem upsert e preservam as regras metodológicas documentadas acima.

**Importante:** a primeira configuração dos dois segredos é manual. Depois disso, as importações podem ser iniciadas pela aba Actions sem baixar o repositório, instalar Python ou executar comandos no computador. O fluxo é manual sob demanda; atualizações agendadas serão habilitadas depois da validação das primeiras execuções.

