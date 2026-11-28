#!/usr/bin/env bash
# Publica a versão mais nova do site: cópia de segurança, baixa o código do GitHub
# (só a branch main) e reconstrói os containers. Roda no servidor, como root.
#
# Quem chama: o GitHub, sozinho, depois de cada merge na main com os testes passando
# (.github/workflows/publicar.yml). A chave SSH do GitHub só consegue rodar este script,
# por causa do "command=" no /root/.ssh/authorized_keys.
# Também dá para rodar à mão:  bash ~/arvore/scripts/publicar.sh
set -euo pipefail
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
LOG=/var/log/arvore-publicar.log
cd "$APP_DIR"

# Nunca duas publicações ao mesmo tempo.
exec 9>/tmp/arvore-publicar.lock
flock -n 9 || { echo "Já tem uma publicação rodando. Tente de novo daqui a pouco."; exit 1; }

# Tudo o que aparece na tela também vai para o registro no servidor.
exec > >(tee -a "$LOG") 2>&1
echo "===== $(date '+%F %T') publicando ====="

echo "1/4 Cópia de segurança antes de mudar"
bash "$APP_DIR/scripts/backup.sh"

echo "2/4 Baixando o código novo do GitHub"
ANTES=$(git rev-parse --short HEAD)
git fetch --quiet origin main
# --ff-only: se alguém mexeu nos arquivos direto no servidor, para aqui em vez de misturar.
git merge --ff-only --quiet origin/main
DEPOIS=$(git rev-parse --short HEAD)
echo "Versão: $ANTES -> $DEPOIS"

echo "3/4 Reconstruindo e reiniciando"
docker compose up -d --build
docker image prune -f >/dev/null   # apaga imagens velhas para o disco não encher

echo "4/4 Conferindo se o site respondeu"
for i in $(seq 1 30); do
  if docker compose exec -T arvore node -e "fetch('http://localhost:3000/api/status').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then
    echo "Pronto. Site no ar com a versão $DEPOIS."
    exit 0
  fi
  sleep 2
done
echo "ERRO: o site não respondeu depois de 1 minuto. Veja: docker compose logs --tail 50 arvore"
exit 1
