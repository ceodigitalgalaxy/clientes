#!/bin/bash
# Valida as migrações num Postgres local (SÓ TESTE; nada vai para o Supabase).
# Precisa do PostgreSQL 16 instalado. Cria um banco temporário, aplica um
# "Supabase mínimo" (auth.uid, storage, vault, papéis), todas as migrações em
# ordem e roda as verificações de crm-e-parcelamentos.sql (permissões incluídas).
# Uso: PGPORT=5499 PGHOST=/tmp admin/test/sql/rodar.sh
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="$DIR/../../../supabase/migrations"
P="psql -U ${PGUSER:-postgres} -v ON_ERROR_STOP=1 -q"
$P -c "drop database if exists dg_teste" -c "create database dg_teste" >/dev/null
$P -d dg_teste -f "$DIR/supabase-minimo.sql" >/dev/null
for f in "$MIG"/*.sql; do
  # pg_net e pg_cron não existem num Postgres comum: os esquemas vêm do arquivo mínimo
  sed -E '/create extension if not exists pg_(net|cron);/d' "$f" | $P -d dg_teste >/dev/null || { echo "✘ migração $(basename "$f")"; exit 1; }
done
echo "✔ $(ls "$MIG"/*.sql | wc -l) migrações aplicadas"
$P -d dg_teste -f "$DIR/crm-e-parcelamentos.sql" 2>&1 | grep -E "ok:|FALHOU|ERROR" | sed 's/^.*NOTICE:  /  /'
$P -d dg_teste -f "$DIR/exclusao.sql" 2>&1 | grep -E "ok:|FALHOU|ERROR" | sed 's/^.*NOTICE:  /  /'
$P -d dg_teste -f "$DIR/recorrencia.sql" 2>&1 | grep -E "ok:|FALHOU|ERROR" | sed 's/^.*NOTICE:  /  /'
$P -d dg_teste -f "$DIR/lixeira.sql" 2>&1 | grep -E "ok:|FALHOU|ERROR" | sed 's/^.*NOTICE:  /  /'
$P -d dg_teste -f "$DIR/perfil.sql" 2>&1 | grep -E "ok:|FALHOU|ERROR" | sed 's/^.*NOTICE:  /  /'
$P -d dg_teste -f "$DIR/anexos.sql" 2>&1 | grep -E "ok:|FALHOU|ERROR" | sed 's/^.*NOTICE:  /  /'
$P -d dg_teste -f "$DIR/etapas.sql" 2>&1 | grep -E "ok:|FALHOU|ERROR" | sed 's/^.*NOTICE:  /  /'
