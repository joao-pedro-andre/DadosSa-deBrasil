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

## Dados

O painel não gera nem simula estatísticas. Indicadores só serão apresentados quando houver registros importados e validados, acompanhados de fonte, definição da métrica, período e situação de atualização.

## Doenças previstas

Dengue, chikungunya, Zika, influenza, febre amarela, COVID-19, tuberculose, hanseníase e malária.