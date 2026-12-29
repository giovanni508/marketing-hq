#!/bin/sh
# Server di prova su http://127.0.0.1:3400 con dati e Claude finti (nessun account vero). Dalla radice del progetto:
#   sh scripts/lavoro/server-prova.sh          lo accende (se la porta è libera)
#   sh scripts/lavoro/server-prova.sh ferma    lo spegne
# I dati stanno in workspace/pglite e workspace/drive-sim (fuori da git); le migrazioni nuove si applicano da sole.
PID=$(netstat -ano | grep -E "127.0.0.1:3400 .*LISTENING" | awk '{print $5}' | head -1)
if [ "$1" = ferma ]; then
  [ -n "$PID" ] && MSYS_NO_PATHCONV=1 taskkill /PID "$PID" /T /F >/dev/null 2>&1
  echo "spento"
  exit 0
fi
[ -n "$PID" ] && echo "già acceso (processo $PID)" && exit 0
LOG=${LOG:-$(cygpath -m "$TEMP")/hq-prova.log}
cd apps/web || exit 1
HQ_LLM_DELAY_MS=${DELAY:-2600} HQ_POLL_MS=600 HQ_PUSH=off nohup npx --no-install next dev -p 3400 -H 127.0.0.1 > "$LOG" 2>&1 &
for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
  sleep 1
  curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:3400/login | grep -q 200 && echo "pronto, registro in $LOG" && exit 0
done
echo "non risponde ancora: guarda $LOG"
