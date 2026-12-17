#!/usr/bin/env bash
# Conversa longa com o servidor local, para ver o contexto crescer (feature 010):
#   npm run conversa-longa -- [turnos] [url]
# Contrato: specs/010-context-metrics/contracts/conversa-longa.md. Gasta cota do modelo configurado no servidor.
# Compatível com o bash 3.2 do macOS.
set -uo pipefail

# Só consulta, e sem userId: não mexe em incidentes nem gera aprendizado.
MESSAGES=(
  "Quais alertas estão disparando agora?"
  "Qual deles é o mais grave, e por quê?"
  "Que serviços nós temos e qual é o tier de cada um?"
  "Algum dos alertas que você citou é de um serviço tier 1?"
  "Há incidentes em andamento?"
  "Qual é o runbook do serviço com o alerta mais grave?"
  "Resuma em três linhas o que vimos até aqui."
  "Com base nisso, o que eu devo olhar primeiro?"
)

fail() { # código, mensagem
  printf '%s\n' "$2" >&2
  exit "$1"
}

usage_error() {
  fail 2 "$1
uso: npm run conversa-longa -- [turnos de 1 a 99, padrão 8] [url, padrão http://127.0.0.1:3000]"
}

for program in curl jq; do
  command -v "$program" >/dev/null || fail 2 "falta o programa $program"
done

[ $# -le 2 ] || usage_error "argumento inesperado \"$3\""
turns=${1:-8}
url=${2:-http://127.0.0.1:3000}
[[ $turns =~ ^[1-9][0-9]?$ ]] || usage_error "número de turnos inválido: \"$turns\""
[[ $url =~ ^https?://. ]] || usage_error "url inválida: \"$url\""

row() { printf '%5s  %12s  %10s  %8s  %15s\n' "$@"; }

row turno promptTokens estimativa llmCalls historyMessages
conversation=""
for ((turn = 1; turn <= turns; turn++)); do
  message=${MESSAGES[(turn - 1) % ${#MESSAGES[@]}]}
  body=$(jq -n --arg message "$message" --arg id "$conversation" \
    '{message: $message} + (if $id == "" then {} else {conversationId: $id} end)')

  # O servidor desiste em 180 s; a espera aqui é um pouco maior, para receber o erro dele.
  response=$(printf '%s' "$body" | curl -sS --max-time 200 -H 'content-type: application/json' \
    --data-binary @- -w '\n%{http_code}' "${url%/}/chat" 2>&1) || {
    reason=${response##*curl: } # só a linha do erro: o -w também escreve quando falha
    fail 1 "turno $turn: sem resposta de $url (${reason%%$'\n'*})
O servidor está no ar? Suba com: npm run dev"
  }
  status=${response##*$'\n'}
  json=${response%$'\n'*}

  if [ "$status" != 200 ]; then
    reason=$(jq -r '.error | "\(.code): \(.message)"' 2>/dev/null <<<"$json")
    fail 1 "turno $turn: o servidor respondeu $status ${reason:-sem explicação}"
  fi

  # Falha do modelo também é 200, com a resposta parcial: continuar só gastaria mais chamadas.
  reason=$(jq -r 'select(.stoppedBy == "error") | .error // "erro desconhecido"' 2>/dev/null <<<"$json")
  [ -z "$reason" ] || fail 1 "turno $turn: a execução falhou no modelo ($reason)"

  values=$(jq -er '[.metrics.promptTokens // "-", ([.metrics.contextBreakdown[]] | add), .metrics.llmCalls,
    .metrics.historyMessages, .conversationId] | if any(. == null) then error else map(tostring) | join(" ") end' \
    2>/dev/null <<<"$json") ||
    fail 1 "turno $turn: resposta inesperada de $url. É o servidor do ops-pilot, na versão atual?"
  read -r prompt estimate calls history conversation <<<"$values"
  row "$turn" "$prompt" "$estimate" "$calls" "$history"
done
