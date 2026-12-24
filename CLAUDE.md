# Dequem · Genealogia (repositório Duarte_Family)

Guia para quem for trabalhar neste código (pessoa ou IA). Leia antes de mexer.

## O que é
Site privado de árvore genealógica da família Duarte Melo, em https://dequem.com.br (desde dezembro de 2026; o endereço antigo familiaduartemelo.de leva ao novo, ver `src/dominio.js`), com a marca **Dequem** (linha "GENEALOGIA", frase "Ocê é fi dequem?").
O dono é o Leo (Wemerson Duarte Melo), que mora em Copenhague e fala português do Brasil.
A ideia é abrir para outras famílias: cada família tem o próprio "livro", separado dos outros.
O propósito, que está nos termos, é ter conversas de família, juntar as prosas num lugar só, unir as famílias e salvar as lembranças dos que se foram.

## Regras de trabalho com o Leo
- Escreva para ele em **português do Brasil**: frases curtas, sem jargão, sem emojis, sem travessão longo, começando pela conclusão.
- O texto do site também é em português do Brasil, simples (o público inclui gente mais velha no interior de Minas).
- Sempre que mudar algo, diga a ele como atualizar o servidor (abaixo).
- Commits e comentários do código em inglês (commits) e português (comentários), como já está.
- **Não mude a identidade visual por conta própria.** O logo (public/brand) é de autoria do Leo. Paleta e fontes foram escolhidas por ele: tema A creme no claro, B escuro no modo noturno e C verde como opção.
- Nunca descarte versões divergentes de relatos de família: todas são guardadas.

## Stack
- Node 22 + Express, better-sqlite3 (WAL), multer (uploads), sharp (fotos), bcryptjs, nodemailer, fflate. Sem framework no front: `public/app.js` em JS puro, `public/index.html`, `public/style.css`.
- Docker + Caddy (HTTPS automático) no servidor Strato (Ubuntu). Na frente, o túnel da Cloudflare (contêiner `tunel`, criado com docker run, vai direto ao `arvore:3000`), porque do Brasil não se chega ao IP da Strato (dez/2026). README, "Túnel da Cloudflare".
- Repositório: github.com/wemersomelo/Duarte_Family (público por enquanto; o Leo pensa em deixar privado).

## Rodar e testar
```
npm install
npx playwright install chromium   # só na primeira vez
npm test        # static, migration, smoke, security, books, crosslinks, guia, ouvir, som, pesquisa, familia, fotos, dominio, cookies, blog, ui: tudo precisa passar
DATA_DIR=/tmp/x PORT=3000 node server.js
```
Os testes usam pasta temporária e `SMTP_HOST=test` (os e-mails ficam em `mail.sent`). Toda funcionalidade nova ganha teste em `test/`. Mudança de tela (HTML/CSS/app.js) ganha teste em `test/ui.js`
(Playwright, navegador de verdade, escondido): não baste testar clicando você mesmo numa sessão de
desenvolvimento, porque isso não fica guardado nem roda de novo sozinho da próxima vez. `test/static.js`
é mais rápido e pega erros de HTML (ex.: dois elementos com o mesmo `id`) sem precisar abrir nada.
No GitHub, `.github/workflows/test.yml` roda `npm test` sozinho a cada push e pull request (aba Actions).

## Atualizar o servidor (o Leo faz)
```
ssh root@85.215.230.78                 # pule se já estiver em root@ubuntu (pelo IP: o nome passa pela Cloudflare)
cd ~/arvore && git pull && docker compose up -d --build
```
Publicação automática: depois de cada merge na `main` com os testes verdes, `.github/workflows/publicar.yml`
entra por SSH com uma chave que só roda `scripts/publicar.sh` (backup, `git merge --ff-only`, `docker compose up -d --build`,
confere `/api/status`). Configuração no README, seção "Publicar sozinho". O comando manual acima continua valendo.
Backup diário: `scripts/backup.sh`, que guarda 30 dias em /root/backups-arvore e inclui os livros das famílias.

## Mapa do código
- `server.js`: todas as rotas e regras (cerca de 1.500 linhas). Seções marcadas com `// ---------- nome ----------`.
- `src/db.js`: esquema SQLite e migrações. Colunas novas sempre por `ALTER TABLE` com checagem `cols()`. Nunca apague dados antigos.
- `src/books.js`: livros por código (ver abaixo).
- `src/brand.js`: marca, lida do .env (BRAND_NAME, BRAND_LINE, BRAND_SLOGAN, FAMILY_SUBTITLE).
- `src/mail.js`: envio; sem SMTP configurado, o site funciona sem e-mail.
- `src/lote.js`, `src/relatos.js`: importação dos relatos de família (lote.csv / pastas de relato) e busca de duplicados.
- `src/sugestoes.js`: sugestões de ligações para o administrador. `src/gedcom.js`: exportação GEDCOM.
- `src/pesquisa.js`: assistente de pesquisa genealógica (seção "Pesquisa genealógica" em Administrar). Acha quem na árvore não tem pai ou mãe (`pontasAbertas`, calculado, não guardado) e monta o link pronto para cada pessoa em cada fonte externa (FamilySearch, Hemeroteca Digital Brasileira, Matricula Online, Museu da Imigração, Arquivo Público Mineiro, Arquivo Distrital de Portugal/DigitArq). Não busca nada sozinho: nenhum desses sites deixa robô raspando. Guarda só o que o administrador marcou (`research_leads`, `research_checks`).
- `src/mapa.js`: mapa dos lugares. Procura a posição de cada cidade das fichas no Nominatim (OpenStreetMap), 1 por segundo, só o nome do lugar; guarda na tabela `places`. `GEOCODER=off` desliga (os testes usam). O mapa na tela usa Leaflet, servido de `node_modules/leaflet/dist` em `/vendor/leaflet`; as imagens do mapa vêm de `tile.openstreetmap.org` (liberado no CSP só para imagens).
- `src/dominio.js`: troca de domínio. `DOMINIOS_ANTIGOS` (espaço entre eles) são endereços que levam ao `DOMAIN` com 302, mesmo caminho; quem tinha entrado ganha os cookies de volta no endereço novo por um código de uso único (`/_passar/CÓDIGO`, 2 min, só na memória). Pedidos que não abrem página (api, fotos) são atendidos no antigo, para abas abertas não quebrarem. Teste em `test/dominio.js`.
- `src/livro.js`: livro para imprimir (`/livro`, só o administrador), uma página por pessoa, mais antigos primeiro. Cada áudio guardado numa ficha ganha um QR para `/ouvir/CÓDIGO` (tabela `listen_tokens`), que toca sem conta.
- `src/blog.js`: blog de dicas de genealogia, só no site principal e **aberto para todos e para o Google** (a árvore e os livros continuam fechados e fora da busca). `/blog` (lista), `/blog/SLUG` (texto, com "Ouvir o texto"), `/blog/escrever` (só o administrador: rascunho, publicar, tirar do ar, apagar, que só esconde), `/blog/img/ID` (fotos limpas, máx. 1600 px, cópia pequena com `?mini=1`), `/sitemap.xml`. `robots.txt` libera só `/blog`, a página de entrada (`/`, só para quem não entrou) e `/termos` (escolha do Leo, dez/2026; ambos com `canonical`, `/privacidade` aponta para `/termos`). Cada texto publicado leva a marcação BlogPosting (data e autor, `marcacao()` em src/blog.js, JSON com `<` escapado). Com `BLOG_HOST` no .env (ex.: blog.dequem.com.br), o blog mora no endereço próprio (`/` lista, `/SLUG` texto, `host()` em `src/blog.js`, antes dos livros); `/blog` e textos publicados do site principal levam para lá (301); escrever e rascunhos ficam no principal; no topo do blog, "Entrar no livro da família". A página de entrada tem o portal `#blog`. O nome na tela é "Blog" (escolha do Leo), não "Dicas". Página do blog (escolha do Leo, dez/2026, opção A entre três): a grade de fotos; o texto de destaque (`destaque`, um só, começa com "Ocê é fi dequem?") vem primeiro, mais largo, com "Comece por aqui"; acima, os assuntos como botões (`.bchips`, `SECOES` em src/blog.js, coluna `secao`): tocar mostra só os textos daquele assunto; o assunto "Dicas do site" (`site`, pedido do Leo, dez/2026) junta os textos sobre usar o próprio Dequem, sem trocar de página; cada cartão mostra o assunto. Texto sem assunto ganha o do endereço (`SECAO_PADRAO`). Assunto e destaque se escolhem em "Escrever no blog". Ouvir no blog (`public/blog.js`): uma frase por vez; o botão vira "Pausar"/"Continuar" com a linha "Lendo em voz alta" (`.saystatus`); pausar volta do começo da mesma frase (o pause() do navegador falha no Android); sem começar em 6 s ou com erro, "Não foi possível iniciar o áudio" e "Tentar novamente"; tocar em outro para o anterior. Tabelas `blog_posts` e `blog_images`. O texto é escrito num jeito simples (`## subtítulo`, `- lista`, `> dica`, `**negrito**`, `[link](https://...)`), transformado por `public/blog-texto.js` (o mesmo no servidor e na prévia), que escapa todo HTML. A tela de escrever mostra o texto já formatado (`public/blog-visual.js`, sem biblioteca de fora): traduz a tela para as marcas e as marcas para a tela; colar de outro site entra limpo. As marcas continuam visíveis em "ver o texto com as marcas". O editor também abre e baixa arquivo .md (modelo em `docs/MODELO-blog.md`: só `título`, `resumo` e, se quiser, `capa` (a foto de capa sugerida, em palavras) no cabeçalho e o texto, nada de notas de edição; todo texto de blog que se preparar fora do site segue esse modelo). Lugar de foto: `![legenda](foto)` sozinho numa linha; no editor vira a caixa "Foto aqui" (Escolher foto, arrastar, várias fotos vão para as caixas na ordem, com a legenda já escrita); no blog a caixa vazia não aparece, e Publicar avisa se falta foto. Fotos: no texto aparecem inteiras (foto em pé com altura limitada); fotos seguidas ficam lado a lado (`.bfotos`, duas por linha no celular). A capa é a única cortada (lista 16:10, alto do texto 16:9): ao escrever, arrasta-se a foto para enquadrar (`cover_focus`, "x y" em %, vira `object-position`). O "Por ..." embaixo do título usa o nome de "Sobre o autor" (se preenchido; senão, o nome da conta guardado no texto). Sobre o autor (tabela `blog_autores`, em "Escrever no blog"): quadro com foto, nome e resumo no fim de cada texto, só quando o autor liga "Mostrar". É público: "Puxar da minha ficha" só sugere nome e cidade natal (nada de datas nem parentes), e a foto é sempre a foto de perfil da ficha do autor (escolha do Leo), servida como cópia limpa de 400 px em `/blog/img/autor/ID?v=ARQUIVO` só com "Mostrar" ligado; trocou na ficha, troca no blog. Fotos sugeridas: no lugar de `foto`, o endereço direto da imagem em images.unsplash.com, images.pexels.com, cdn.pixabay.com ou upload.wikimedia.org (`FONTE` em blog-texto.js), com o crédito na legenda ("Foto: Nome / Unsplash"); linhas seguidas, sem linha em branco, são opções do mesmo lugar; `capa:` aceita "texto | url | url" (até 3). O editor mostra as opções (prévia por `/api/blog/sugestao`, só o administrador) e "Usar esta foto"/"Usar as fotos sugeridas" fazem o servidor baixar (só desses sites, só https, até 20 MB, redirecionamento só entre eles) e guardar como foto do blog. Nos testes, `BLOG_FONTE_TESTE` troca esses sites por um servidor local. Marca de rascunho esquecida (`[arquivo ou autor]` sem link, `(preencher ...)`, TODO, XXX só em maiúsculas, ou sobra de foto sugerida: endereço de Unsplash etc. fora de uma linha de lugar de foto) não deixa publicar: o editor avisa o que falta e o servidor recusa (`pendencias()` em blog-texto.js). Endereço (slug): vem do título; texto apagado não segura o endereço, e ao publicar o rascunho antigo do mesmo título também cede (`slugLivre`); endereço antigo de texto publicado fica em `blog_slugs_antigos` e leva ao novo (301). A cada início, `src/blog.js` conserta os publicados: "-2" volta ao endereço do título quando livre, sai sobra de foto sugerida, links para endereços que não existem mais vão para o texto certo; o texto de antes fica em `blog_posts_antes`. Trechos de textos já publicados que precisam mudar (ex.: link que parou de abrir) vão em `src/blog-revisoes.json` (`slug`, `antes`, `depois`): ao iniciar, troca só se o trecho de antes ainda está lá, uma vez só, com o texto de antes guardado. Se uma revisão nova muda um trecho que uma entrada antiga de acrescentar pôs (ex.: "Seu próximo passo"), tire a entrada antiga já aplicada no site, senão ela põe o trecho de novo. Os trechos de antes vêm do texto no ar (convertido com `BlogVisual.paraTexto`). Link pago (guest post, parceria): `[texto](https://... "patrocinado")`, botão "Link pago" no editor; vira `rel="sponsored noopener"` (regra do Google) e o texto mostra "Este texto tem link patrocinado". Página `/blog/parcerias` (no blog: `/parcerias`, no rodapé e no sitemap): o que aceita, regras e o e-mail (`PARCERIAS_EMAIL`, senão `LEGAL_EMAIL`). Partilhar (fim de cada texto publicado): links simples para WhatsApp, Facebook e e-mail, "Copiar o link" e "Partilhar..." (menu do celular, `navigator.share`); nenhum script de rede social. Comentários (tabela `blog_comentarios`, escolha do Leo: "tipo Reddit"): só quem tem conta num livro comenta (escolha do Leo, para incentivar a começar o livro); quem não tem vê o convite para entrar ou ir a `/comecar`. Entrou no livro, entrou no blog (escolha do Leo): com `BLOG_HOST`, o site principal põe o cookie `leitor` no domínio comum (`passe()` em src/blog.js, chamado no server.js depois da sessão; `dominioDaEscolha`), e "Sair" do site apaga (`sair()`). Sem conta, o blog mostra "Entrar" (`/blog/comentar/SLUG`: entra no site e volta para `#comentarios`) e "Criar conta" (`/comecar`). Conta de livro por código: "Sua conta é do livro de outra família?" pede o e-mail e manda um código de 6 números (`/api/blog/leitor/codigo` e `/entrar`; `contaDoEmail()` procura nos bancos dos livros). Tabelas `blog_leitores`, `blog_sessoes`, `blog_codigos`; cookie `leitor` 180 dias, não abre livro nenhum. O nome é o da conta; o e-mail só o administrador vê; "Bloquear" (`/api/blog/leitores/ID/bloquear`) impede comentar e tira todos os comentários da pessoa; aparecem na hora, com "Responder" (um nível, `parent_id`; resposta de resposta vai para o comentário de cima) e "Denunciar". Preconceito, racismo ou ofensa: o administrador apaga em "Escrever no blog" (apagar só esconde). Palavra da lista `SUSPEITAS` (src/blog.js) ou 3 denúncias deixam o comentário escondido (`pendente`, com `motivo`) até ele "Mostrar no blog". Campo escondido contra robô, no máximo 2 links, 5 por 15 min por IP (só na memória); termos seção 3.10. Texto da semana: `POST /api/blog/receber` com `Authorization: Bearer` e a `BLOG_CHAVE` do .env (sem ela, desligado) recebe o .md e guarda como **rascunho**, nunca publica; mesmo título não duplica; avisa o administrador; 10 chaves erradas em 15 min fecham a porta, guarda sozinho o rascunho, conta palavras e mostra a prévia do Google e do WhatsApp. Por decisão do Leo (dez/2026), só ele escreve por enquanto; uma conta de autora (a pesquisadora) pode vir depois. Teste em `test/blog.js` e `test/ui.js`.
- `public/comecar.html/.js`: página pública para pedir um livro. `public/termos.html`: termos e privacidade (GDPR + LGPD), versão `TERMS_VERSION`.
- `scripts/novo-livro.sh`: método antigo, um site por subdomínio. Ainda funciona, mas o normal agora é o livro por código.

## Arquitetura dos livros (várias famílias)
- O site principal (`dequem.com.br/`) é o livro da Família Duarte Melo, e o administrador é o Leo.
- Pedido em `/comecar` → aviso ao administrador → botão **Aprovar e criar o livro** → `books.create()` gera um código de 5 caracteres, sem I, L, O, 0 e 1 (ex.: `K7P2Q`).
- O livro fica em `dequem.com.br/K7P2Q`, com dados em `data/livros-codigo/K7P2Q/`.
- A pessoa recebe por e-mail o link com `?chave=` (a chave de instalação) e cria a conta de administrador daquele livro.
- Cada livro roda como **processo separado** (fork do mesmo `server.js` com `BOOK_CODE`, `DATA_DIR`, `PORT`=socket unix).
  - O principal repassa `/K7P2Q/...` para ele (proxy em `src/books.js`).
  - O livro dorme depois de 30 min sem uso; perto da meia-noite de Brasília todos acordam para o resumo diário.
- Dentro do livro:
  - `BASE='/K7P2Q'`;
  - cookies com nome próprio (`sid_K7P2Q`, Path=/K7P2Q);
  - `baseUrl()` já inclui o BASE.
- No front, `BASE` vem de `<meta name="book-base">`. A função `api()` prefixa sozinha. Endereços montados à mão precisam de `${BASE}`, por exemplo `/api/files/...`, `/convite/`, `/senha/`, `/familia/`.
- Isolamento é regra: nada de um livro pode aparecer em outro. Há testes disso em `test/books.js`. Mantenha.
- Ligação entre livros (única exceção ao isolamento, `cross_links` no hub): um livro pede, o administrador do outro confirma quem é a pessoa em comum. Caso do Leo: o cônjuge tem o livro da própria família, e pela ficha dele se veem os pais, irmãos etc., só para ver; se estiver fechado, o administrador abre ali mesmo ("Abrir os nomes do meu lado"). Os pais, avós, irmãos e filhos de lá que não estão aqui aparecem direto na árvore e na ficha da pessoa ligada, tracejados e só para ver (`familiaLa`, `novosDeLa`; pedido do Leo, 22/12/2026, que não achava o botão). Se só o outro cônjuge está ligado, a ficha oferece "Pedir a ligação desta pessoa". Ao juntar fichas repetidas (merge), a ligação passa para a que fica (`moverLigacoes`). Os livros nunca se juntam: "Ver a família no outro livro" (`GET /api/cross-link/ID/family`) só mostra, sem gravar nada. Cada administrador escolhe o que o seu lado abre (`from_level`/`to_level`: 0 só a pessoa em comum, 1 nomes dos parentes próximos, 2 também datas e lugares dos falecidos) e vale o menor dos dois. Vivos aparecem com nome (escolha do Leo, 21/12/2026); menor não aparece; quem pediu para ocultar, ou pode ser menor (sem ano, sem filhos, sem cônjuge), sai sem nome (`familiaParaOutroLivro`). Ligações de antes começam em 0. Ficha somada (pedido do Leo, 21/12/2026, "deve se somar as informações"): a pessoa em comum, se já faleceu, mostra nos dois livros as datas, lugares e apelidos de ambos (vazio aqui, entra o de lá; diferente, aparecem os dois), sempre com o nome do livro de origem (`somaDe()` no app.js). Histórias, informações, lembranças e fotos só se somam quando os dois administradores ligam (`from_ficha`/`to_ficha`), sem o nome de quem escreveu; documentos nunca (`fichaParaOutroLivro`). A soma é só na tela, nada é copiado de um banco para o outro. Parentes repetidos (Leo: a soma vale também para eles, com o mesmo nome): `parentesRepetidos()` sugere quem tem o mesmo nome **e** o mesmo lugar na família a partir de alguém já ligado (só falecidos, homônimos no mesmo lugar ficam de fora); um administrador pede, o do outro livro confirma, e cada par vira uma ligação com `base_id`, que segue as escolhas da ligação principal e se desfaz junto com ela. Confirmado o pai, os pais dele viram a próxima sugestão. "Desfazer a ligação" em Administrar, Ligações entre livros. **Uma autorização só** (pedido do Leo, 22/12/2026): o pedido do administrador já abre tudo do lado dele (`tudo`); quem recebe vê a janela `#xadlg` (abre sozinha ao entrar, `pedidoDeLigacao()`), com todas as opções do que pode passar (nomes com a linhagem, datas dos falecidos, histórias e fotos, parentes repetidos), e autoriza ou não. Como vale a escolha mais fechada, a escolha dele serve para os dois lados. Pedido de membro ainda precisa do sim do administrador do próprio livro. `from_auto`/`to_auto` com os dois lados em 1: `juntarRepetidos()` soma sozinho os repetidos falecidos, avisa os dois administradores e confere uma vez por dia (`juntarDoDia`). Linhagem inteira (pedido do Leo, 22/12/2026, para ver a do cônjuge): passa junto com os nomes, sem opção à parte (`from_linha`/`to_linha` ficaram sem uso); cada pai e mãe de `/family` traz os pais dele (`subir`, até 31 gerações), e aparecem na árvore e na janela da família para qualquer conta do livro. Antepassado sem data nenhuma: `tetoNasc()` conta 15 anos por geração a partir do descendente; se só pode ter nascido até `DEAD_BEFORE`, é falecido; na dúvida, conta como vivo (só o nome). Vale só na linhagem. "Ver a ficha" de cada antepassado (`/api/cross-link/ID/antepassado/CAMINHO`, caminho em f/m para o código da ficha não sair): do falecido, tudo menos documentos, conforme as opções marcadas; do vivo, só o nome, e o resto só com a autorização dele (`somaViva()`). Mudar depois: "Escolher o que passa" (`/juntar`). Em Administrar fica só o resumo (`resumoLigacao()`: passa agora, falta você, falta a outra família), e cada ligação minimiza numa linha, que o aparelho lembra (`localStorage`, `xlFechada...`); as escolhas moram todas na janela, que mostra em cada opção se a outra família já autorizou. Pessoa viva (escolha do Leo): datas, lugares e apelidos só passam se ela mesma autorizar na própria ficha (`users.soma_ficha`, `PUT /api/me/soma`, `vivaDeixou()`); nem o administrador faz por ela. Foto de perfil (pedido do Leo, 22/12/2026): sem foto aqui, a bolinha mostra a do outro livro (`fotoLa()`), com o nome de onde veio; do falecido, com as histórias e fotos ligadas nos dois lados; do vivo, só com o sim dele (`users.soma_foto`, separado do sim das datas). Ao juntar fichas repetidas no mesmo livro, a foto passa se faltar, e havendo duas a outra vai para a galeria. Teste em `test/crosslinks.js`.

## Regras do site (já implementadas, não quebre)
**Papéis**
- admin, member (membro) e viewer (leitor).
- Visitante pelo "link da família" só vê: dos falecidos, tudo; dos vivos, só nome, apelido e ligações.

**Quem edita uma ficha** (`canManagePerson`)
- o administrador;
- a própria pessoa (quando se identificou com "Esta pessoa sou eu");
- quem cadastrou, enquanto a pessoa não assumir a ficha;
- os parentes diretos, se a pessoa já faleceu.

Parente não direto recebe um aviso para falar com os parentes diretos.

**"Esta pessoa sou eu" e "não sou eu"**
- "Esta pessoa sou eu" pede confirmação e avisa o administrador.
- "Não sou eu" desfaz tudo o que a pessoa alterou (`revertSelfChanges`).

**Avisos e resumo por e-mail**
- Avisos (`notifications`) vão para os parentes diretos e para o administrador quando alguém acrescenta ou muda algo.
- O resumo por e-mail é opcional: no máximo 1 por dia, à meia-noite de Brasília, com o que aconteceu até as 20h.

**Documentos e fotos**
- Documentos (`files.doc=1`), como certidões e carteira de trabalho, só o administrador vê. Os outros veem só os dados que entraram na ficha.
- A foto de perfil (`files.profile=1`) não se repete na galeria.
- Fotos leves: bolinhas e miniaturas pedem `/api/files/ID?mini=1` (`miniUrl()` no app.js), uma cópia de até 480 px feita na primeira vez e guardada em `uploads/mini`. A original fica inteira e abre ao tocar. Teste em `test/fotos.js`.

**Contagem de visitas (Google Analytics 4)**
- Só com `GA_ID` no .env (ex.: `G-ABC123XYZ`). Sem ele, nada do Google aparece, nem o aviso, e os termos dizem que não há contagem.
- `public/cookies.js` (servido por `/cookies.js`, com o código posto pelo servidor) pergunta antes: "Pode contar" ou "Não, obrigado", com o mesmo peso. Nada do Google carrega antes do sim. Escolha no aparelho (`localStorage`, chave `cookiesGA`) e, com `BLOG_HOST`, também num cookie `cookiesGA` do domínio comum (`.dequem.com.br`, `dominioDaEscolha()` no server.js), para o site e o blog perguntarem uma vez só; vale a do cookie. "Cookies" no rodapé e nos termos (`data-cookies`) muda a escolha; recusar apaga os cookies `_ga`. Quem entrou tem a resposta guardada também na conta (`users.cookies_ga`, `/api/me/cookies`, no livro com o BASE): navegador novo pergunta à conta antes de mostrar o aviso (pedido do Leo, dez/2026: aceitou uma vez, não pergunta mais). O aviso é um `<dialog>`: com uma janela do site aberta (`dialog:modal`, ex.: termos, editar), ele sobe por cima dela (`showModal`), senão os botões não respondem ao toque.
- O Google recebe só o tipo de página: sem ?parâmetros, sem #pessoa, sem os códigos de convite, senha, link da família e áudio, e com título fixo. Sinais de publicidade desligados. Na conta do GA, a "medição otimizada" fica desligada.
- O CSP só libera o Google quando há `GA_ID`. Os textos dos termos ficam entre `<!--GA-->` e `<!--SEMGA-->`. Teste em `test/cookies.js`.

**Proteções dos termos**
- Contas só para maiores de 18 anos.
- Menores só com autorização dos responsáveis e com visão restrita.
- Cor/raça e origem de pessoa viva só a própria pessoa preenche.
- "Ocultar meus dados" (oposição).
- Denúncias de conteúdo.
- Exportar e apagar a conta.
- Aceite de termos versionado.

**Família**
- Cada pessoa tem um pai e uma mãe, casados ou não. Não existe "filho legítimo" e não deve existir.
- Meio-irmãos aparecem como "por parte de pai/mãe"; filhos aparecem agrupados pelo outro pai ou mãe; há a seção "Teve filhos com".
- A ficha tem seções: Pais, Cônjuge, Filhos e Irmãos fixas; Tios e Primos de cada lado recolhíveis, com contagem.
- O marcador "não teve / não deixou descendentes" tem nota explicando a diferença.

**Duplicados**
- A busca não pergunta sobre pessoas com pais conhecidos diferentes.
- O administrador junta fichas (merge) ou marca "pessoas diferentes".

**Entrar**
- No site principal, quem não entrou vê a página de entrada (`/comecar`) no endereço `/`. O formulário de entrar fica em `/entrar`. Depois de entrar (ou pelo link da família), `/` mostra a árvore. Dentro de um livro (`/K7P2Q`) continua o formulário direto.
- Senha, código de 6 números por e-mail (10 min, 5 tentativas) ou "esqueci a senha" (link de 1 hora).
- "Esqueci a senha" aparece sempre. Sem e-mail configurado, o pedido vira aviso para os administradores, que mandam o "link de nova senha" (Administrar, lista de contas). Se o próprio administrador esquecer: `docker compose exec arvore node scripts/link-senha.js email [CODIGO]` no servidor.
- As respostas nunca revelam se o e-mail tem conta.

**Ideias da família (dezembro de 2026)**
- Versões da família (tabela `versions`): quando os parentes contam diferente, cada versão fica com quem contou e aparece na ficha ("Na ficha: Catuji / Itaipé, segundo Sebastião"). "Usar esta na ficha" troca, e a de antes vira versão. As notas antigas "Outra versão de..." e "Versão anterior de..." dos relatos aparecem no mesmo lugar (o `app.js` lê o texto da nota).
- Vários apelidos: `people.nicks`, um por linha. A busca faz um item por apelido.
- Pergunta da semana: uma semana pergunta os pais de quem não tem pai ou mãe na árvore (falecidos e mais antigos primeiro); na outra, "O que você se lembra de...?" sobre um falecido com poucas lembranças (`tipoDaSemana`, semanas ímpares; `PERGUNTA_TIPO` fixa um tipo nos testes). Cada pessoa só recebe pergunta sobre os próprios antepassados (`antepassados()`, escolha do Leo); quem não disse qual é a sua ficha não recebe, o administrador recebe uma da árvore toda. Cada um tem a sua pergunta guardada na semana (`settings` `pergunta:<usuário>`) e recebe um aviso. Resposta em formulário (`#pgdlg`, `POST /api/pergunta/responder`, escolha do Leo): só os campos que faltam; o que estava vazio na ficha entra na hora, com quem contou nas Fontes; o que é diferente vira versão; pai e mãe viram versão e o administrador liga com um toque ("ligar como pai/mãe": liga à pessoa de mesmo nome ou cria a ficha; com dois nomes iguais pede para usar Editar). Chega fechada (`#pgDet`, um `<details>`): só "Pergunta da semana, toque para participar"; abre quem quiser. O administrador pode trocar. "Não sei, fechar" esconde a pergunta naquele aparelho até a semana seguinte ou até vir outra pergunta (`localStorage`, chave `pgFechada...`).
- "Quem é esse na foto?": foto sem dono (`files.person_id = ''`), respostas em `photo_answers`; o administrador põe na ficha. Visitante do link não vê.
- Cozinha e ditados (tabela `cozinha`): receitas, ditados e músicas, com quem ensinou e foto.
- Sem DNA: o site não coleta DNA (frase na página de entrada e nos termos).
- Estado civil (`people.relation`; na tela chama "Estado civil", pedido do Leo, dez/2026). Pessoa nova começa como solteiro(a), menos quando já vem ligada a um cônjuge; ficha antiga não muda. Valores: casados (vazio), amigados, companheiros, só tiveram filhos juntos, ou solteiro (sem cônjuge). Mais de uma família: cada outro cônjuge aponta para a pessoa em `spouse_id` e guarda na própria ficha o tipo, a data e o lugar daquela união (`uniao()` no `app.js`). A ficha lista cada um com o tipo.
- Tela de editar pessoa: o botão Salvar fica preso no fim da janela (`.savebar`). O que se escreve vira rascunho no aparelho (`localStorage`, chave `rascunho...`) e volta ao abrir a mesma ficha; some ao salvar, em "Descartar" ou ao clicar em "Sair". Nada vai ao servidor antes do Salvar, porque cada gravação avisa os parentes.
- Sugestões de lugares: nos campos de local (`data-lugares`) e na versão de um local, a lista mostra primeiro os lugares já na árvore e depois as 5.570 cidades do Brasil (`public/cidades-br.json`, do pacote MIT estados-cidades, dados do IBGE). Nada vai para serviço de fora; o Nominatim não permite autocompletar.

**Para quem não lê (ouvir e contar falando)**
- Cada parte tem um botão de alto-falante (`.say`, `data-say="chave"`): o celular lê em voz alta pela voz do próprio aparelho (Web Speech API). Os textos ficam em `sayText()` no `app.js`; parte nova ganha o seu. Cada alto-falante fica dentro da parte a que pertence, nunca solto na página (pedido do Leo, dez/2026): no título da seção, no canto do quadro ou dentro do campo (o da busca fica dentro do campo de procurar, `.qsay`). O que explica o site todo fica na janela "Como usar o site" (`how` lê o `site` e depois as instruções).
- "Contar falando" (`#voicedlg`): o membro grava áudio no celular; vai para a tabela `audios` (arquivos em `uploads/audios`), só o administrador ouve em Administrar > Relatos de entrevista. Ele pode guardar o áudio na ficha (vira um arquivo `audio/*` da pessoa). Nada é apagado.
- Busca pelo som (`public/som.js`): se o nome sai escrito de outro jeito (microfone do teclado, "Vilza" em vez de "Wilsa"), a busca mostra "Nomes parecidos" (W/V, S/Z, ss/ç, h mudo, letras dobradas, Luiz/Luis). A lista sai em ordem de proximidade (`Som.ordenar`): nome igual, começa com essas palavras, tem as palavras, soa igual, começa assim, contém, soa quase igual, parte do nome (3+ palavras), e por último quem só tem o texto no lugar ou nas anotações. Teste em `test/som.js`.
- Microfone da busca (`#qMic`): o site escuta o nome em pt-BR (SpeechRecognition do navegador, até 5 palpites), busca com todos e lê em voz alta quem achou. Cada nome na lista tem foto ou iniciais e alto-falante (`data-say="hit:ID"`). Some quando o navegador não tem reconhecimento de voz.

**Para quem enxerga pouco e celular simples**
- A árvore e a ficha aparecem só depois de desenhadas e com as letras carregadas (`#main.abrindo`), para nada pular de lugar.
- Menu do topo (pedido do Leo, dez/2026): no topo ficam só o logo, a busca, "+ Adicionar pessoa", a Pergunta da semana e o botão **Menu** (`#menuBtn`, `#menuPainel`). O resto fica no menu, em grupos: A família (mapa, fotos, cozinha, enviar conversa), Ler e aprender (blog, "Como usar o site", que abre a janela `#howdlg`) e Sua conta (avisos, administrar, "Minha conta" com a senha e baixar/apagar os dados, tema, sair). O botão Menu mostra um número quando há avisos novos ou pedidos para o administrador (`menuSinal()`). Opção nova de site vai para o grupo certo do menu, não para um botão novo no topo.
- "Como usar o site" (`#howdlg`, pedido do Leo, 24/12/2026): cinco categorias (`.asec` com `data-cat`: Começar, Pessoas da família, Histórias, Sua conta, Para o administrador) e, dentro, uma lição por processo (`.feito` com `data-aj`), em passos numerados e com alto-falante próprio (`ajuda:CHAVE`). Chega tudo fechado (`abrirAjuda()`); `data-para` (escreve, admin, principal) mostra só o que a conta pode fazer. **Função nova no site ganha a sua lição ali, e botão que muda de nome muda na lição:** `test/static.js` confere se tudo que está em `<b>` existe na tela.
- Fechar sempre à vista (pedido do Leo, 22/12/2026): o Menu tem a linha "Menu / Fechar" presa no alto (`.mhead`, `#menuFechar`) e não passa da altura da tela (no celular cobre a tela, preso no lugar). Nas janelas (`dialog`), a linha do `.closeDlg` fica presa: no alto (`.dlghead`) quando está antes dos campos, senão no pé (`.dlgfoot`), marcadas sozinhas pelo app.js ao abrir a página. Janela nova com Fechar ganha isso sem fazer nada.
- Aviso rápido (toast, pedido do Leo, 22/12/2026): `toast(msg)` no app.js mostra embaixo da tela "Pronto! ..." por 3,5 s (`#toast`, `role="status"`). Toda gravação que dá certo pela `api()` (POST, PUT, DELETE) mostra um aviso padrão (`avisoPadrao`, com textos por endereço); entrar, sair e marcar avisos como lidos não mostram (`SEM_AVISO`); `{ quieto: true }` nas opções da `api()` desliga. Com uma janela aberta, o aviso vai para dentro dela (senão ficaria atrás). Função nova que grava ganha aviso sozinha; para um texto melhor, ponha o endereço em `avisoPadrao` ou chame `toast()` depois.
- Itens já resolvidos minimizados (pedido do Leo, 22/12/2026): em Administrar, pedido de livro atendido, denúncia resolvida e gravação já passada aparecem numa linha só (`minimizado()` no app.js, `details.feito`); tocar abre, "Minimizar" fecha. Lista nova com itens resolvidos usa o mesmo. Administrar fica em quatro grupos (pedido do Leo, 24/12/2026, `.agrupo`): Precisa de você, Pessoas e acesso, Histórias e pesquisa, Guardar e publicar; dentro de cada grupo, ordem alfabética. Seção nova vai para o grupo certo. Cada seção de Administrar (`.asec`) tem o mesmo "ver"/"minimizar" no título e o botão "Minimizar" no fim, postos sozinhos pelo app.js.
- Ficha mais limpa (pedido do Leo, 22/12/2026): as permissões (foto de perfil pública, pais e avós para outro livro, ocultar os dados) ficam juntas no botão de três pontinhos ao lado do nome (`.perfilbtn`, `#perfilCfg`). O cabeçalho da ficha (`.phead`) tem 18 px de espaço embaixo: a foto não encosta na linha de baixo. "Registrado por" e o aviso "Esta pessoa também está na árvore da família..." (com "Ver a família no outro livro") ficam em Mais, "Sobre esta ficha" (`#fichaInfo`). Nada do outro livro fica solto na ficha (pedido do Leo, 24/12/2026), nem o que pede autorização, que também aparece em Administrar: tudo de `crossBadge()` vai para `#fichaInfo`, e a escolha da própria pessoa viva (`somaViva()`: datas e foto no outro livro) fica nos três pontinhos.
- Lista de pessoas (embaixo da árvore) chega fechada (pedido do Leo, 22/12/2026): só o título com a contagem e "Ver a lista" (`#listaBtn`, `listaAberta`); aberta, aparecem os nomes e "Ver todas as pessoas".
- Botões da ficha (pedido do Leo, dez/2026): à vista só "+ Acrescentar", "Contar falando", "Editar" e "Mais" (`fichaAcoes()` no app.js). "+ Acrescentar" abre um menu com "Sobre esta pessoa" (informação, lembrança, fotos e documentos, vídeo ou link, outra versão) e "Parentes" (irmão, filho, cônjuge); "Mais" tem "Esta pessoa está em outro livro?", "Esta pessoa está duplicada?" (só o administrador; mostra a escolha `#dupBox` para juntar fichas), "Sobre esta ficha", "Esta pessoa não sou eu" (na própria ficha), "Denunciar algo falso ou ofensivo" e Excluir; nada disso fica solto embaixo da ficha (pedido do Leo, 24/12/2026). Menus da ficha usam `data-drop`; cada opção mantém o seu `data-act`.
- Foto na árvore em cima do nome (escolha do Leo, 17/12/2026, depois de experimentar ao lado). `drawChart` mede cada cartão depois de desenhar e aumenta a altura da geração que precisar: nome e data nunca ficam cortados (teste em `test/ui.js`).
- Letra mínima: nomes na árvore 15 px, datas 13 px no celular. Nada clicável dentro de `<summary>` (o alto-falante de Tios/Primos fica em `.kfoldbox`). A árvore fica dentro de `<main>`.

**Segurança**
- CSP sem script inline.
- Bloqueio de outra origem (CSRF).
- Limite de tentativas.
- `X-Robots-Tag: noindex` em tudo, menos o blog, a página de entrada e `/termos` do site principal.
- Uploads até MAX_UPLOAD_MB.
- Arquivos do site com versão: toda página HTML sai com `/app.js?v=HASH`, `/style.css?v=HASH` etc. (`comVersao()` no server.js, hash do arquivo). O Cloudflare guarda .js e .css por 4 horas no navegador; sem a versão, página nova com app.js velho ficava em branco depois de entrar (21/12/2026). Arquivo novo em `public/` ligado por `<script src="/x.js">` ganha a versão sozinho.
- Ícone do site (aba, celular, aplicativo instalado): o logo colorido sobre o creme `#F8EFE6` (pedido do Leo, 22/12/2026; antes era branco no laranja). Arquivos `public/brand/icon-*.png`, feitos a partir de `logo.png`, também com versão no endereço (`<link rel="icon">` e `icone()` no manifesto).

## Pendências conhecidas
- Revisão jurídica dos termos.
- Repositório privado.
- Registrar domínios (dequem.com, .com.br, .app) e a marca (EUIPO classes 9 e 42; INPI).
- LEGAL_EMAIL: hoje é arvorefamiliaduarte@gmail.com (padrão no código, não cai mais no SMTP_USER). Falta um endereço no domínio próprio da marca.
- Desligar familiaduartemelo.de (o Leo quer, daqui a uns 6 meses): antes, reimprimir livros com QR antigo e conferir se a caixa de e-mail do site (SMTP_USER) não é desse domínio.
- Conferir no celular a ficha com meio-irmãos (feito por último, testado só automaticamente).

## Material da pesquisa (fora do código)
Os relatos e relatórios ficam no PC do Leo em `genealogical tree/relatorios/` e no projeto "GENEALOGIC TREE" do claude.ai. O site importa relatos pela pasta de entrada (`RELATOS_INBOX`) ou por Administrar.
