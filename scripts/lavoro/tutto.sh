#!/bin/sh
# Tutti i controlli prima di un'uscita, a gruppi che il PC regge (circa 4 minuti). Dalla radice del progetto:
#   sh scripts/lavoro/tutto.sh > tutto.log 2>&1
# Con il PC carico cadono a volte evals («giro completo simulato», tempo scaduto), hq-tray (EPERM) e
# officina-revisione (velocità): si rilanciano da sole prima di preoccuparsi.
g() { d=$1; shift; (cd "$d" && npx --no-install vitest run "$@" 2>&1 | grep -E "×|FAIL|Tests |AssertionError|Error:" | sort -u | sed "s#^#[$d $*] #" | cut -c1-300); }
(pnpm -w typecheck 2>&1 | grep -E "error|Tasks:|Failed" | head -8); (cd agents && npx --no-install tsc --noEmit | head -5)
pnpm -w lint 2>&1 | grep -E "lint/|×|Found" | head -5
g packages/core & g agents & g packages/runtime & g packages/evals & wait
g packages/db --shard=1/2 & g apps/web --shard=1/4 & wait
g packages/db --shard=2/2 & g apps/web --shard=2/4 & wait
g apps/web --shard=3/4 & g packages/connectors & g packages/ui & g packages/learning & g packages/taxonomy & wait
g apps/web --shard=4/4 & g packages/costs & g packages/memory & g packages/drive & g apps/computer & wait
node scripts/genera-hq-light.ts --controlla 2>/dev/null | tail -1
CI=1 pnpm install --frozen-lockfile --lockfile-only 2>&1 | tail -2
date
