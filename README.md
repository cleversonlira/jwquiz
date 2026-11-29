# Quiz Bíblico ao vivo

Um quiz em grupo e em tempo real. O apresentador libera cada pergunta, os participantes respondem pelo celular e, quando a resposta é revelada, todos veem a explicação com um link para o texto da Tradução do Novo Mundo no jw.org (wol.jw.org).

## Como usar

```bash
npm install
npm start
```

1. No computador ligado à TV ou ao projetor, abra **http://localhost:3000/host** e crie a sala.
2. Os participantes, **na mesma rede Wi-Fi**, leem o QR code ou abrem o endereço que aparece na tela e digitam o código da sala e o nome.
3. Use **Liberar pergunta → Revelar resposta → Placar → Próxima**. No fim aparece o pódio com a pontuação de todos.

Ao criar a sala, você escolhe quais categorias e dificuldades entram na partida, vendo quantas perguntas estão disponíveis. Também pode marcar "Começar pelas mais fáceis", para a dificuldade aumentar ao longo do jogo.

Cada acerto vale conforme a dificuldade: **Fácil 100, Médio 150 e Difícil 200 pontos**. Com o cronômetro ligado (10, 20, 30 ou 60 s, escolhido ao criar a sala), a resposta certa ganha também um bônus por rapidez de até o mesmo valor (até +200 numa difícil respondida na hora), diminuindo de forma linear até 0 no fim do tempo. Quando o tempo acaba, as respostas são bloqueadas e o apresentador revela quando quiser. Se um participante recarregar a página ou o celular bloquear, ele volta para a partida automaticamente. Se fechar a aba, basta entrar de novo com o mesmo nome para recuperar a pontuação. Cada aba do navegador conta como um participante diferente.

Para hospedar na internet, defina `PUBLIC_URL`, que é o endereço usado no QR code:

```bash
PUBLIC_URL=https://meu-quiz.exemplo.com npm start
```

## Cadastro de perguntas

Abra **http://localhost:3000/admin**, ou clique em "Gerenciar perguntas" na tela do apresentador. Nessa tela você pode:

- criar, editar e excluir perguntas com 2 a 4 opções (dá para fazer perguntas de verdadeiro ou falso);
- classificar cada pergunta por **categoria** (escolha uma da lista ou digite uma nova) e **dificuldade** (Fácil, Médio ou Difícil), e filtrar a lista por elas;
- escolher a referência em listas (livro, capítulo, versículo inicial e final). O texto, como "Mateus 26:14-16", e o link do jw.org são gerados automaticamente, e você pode conferir o link antes de salvar;
- escrever a explicação e o termo usado em "Pesquisar o assunto";
- buscar perguntas e exportar todas num arquivo JSON, como backup.

As perguntas são gravadas em `questions.json`. Alterações feitas durante uma partida valem a partir da próxima sala criada.

**Acesso:** por segurança, o cadastro só abre no próprio computador que roda o servidor, assim os participantes na mesma rede Wi-Fi não conseguem alterar as perguntas. Para abrir de outro aparelho, defina uma senha (usuário `admin`):

```bash
ADMIN_PASSWORD=minhasenha npm start
```

Quando o app estiver hospedado na internet (com `PUBLIC_URL`), a senha é obrigatória.

## Teste

Com o servidor rodando:

- `npm test` simula partidas pela API (pontuação, cronômetro, filtros).
- `npm run test:browser` abre navegadores de verdade, com 5 dispositivos e várias abas, simulando toques humanos simultâneos, recarga de página, volta pelo nome e apresentador em duas abas. Ele usa o Chromium do Playwright (`npx playwright install chromium`) ou o Chrome instalado: `CHROME_PATH=/usr/bin/google-chrome npm run test:browser`.

O servidor registra no terminal as entradas, saídas, reconexões e perguntas de cada sala, o que ajuda a investigar problemas. Para desativar, use `QUIET=1 npm start`.

## Aviso

Este é um projeto pessoal, sem ligação oficial com o jw.org. As perguntas são de autoria própria e os textos bíblicos não são copiados para o app: o app só traz links para o site oficial.

## Hospedar na VPS

Os arquivos ficam em `deploy/vps/`, no mesmo padrão dos outros projetos: Docker na VPS, nginx do servidor na frente, com HTTPS pelo certbot.

1. Crie no DNS um registro **A** do domínio escolhido apontando para o IP da VPS.
2. Primeira vez: `DOMAIN=quiz.seudominio.com deploy/vps/deploy.sh --setup`
   - cria `/opt/quiz/.env` na VPS com `PUBLIC_URL` e duas senhas aleatórias (mostradas no fim): `ADMIN_PASSWORD` para o `/admin` e `HOST_PASSWORD` para o `/host`. Depois você pode trocá-las no `.env`;
   - sobe o contêiner (porta interna 127.0.0.1:8795), configura o nginx com WebSocket e emite o certificado.
3. Atualizações: `deploy/vps/deploy.sh`

As perguntas cadastradas pelo `/admin` no servidor ficam no volume Docker `quiz_dados` e **não** são sobrescritas pelos deploys. O `questions.json` do projeto só é usado para iniciar o volume na primeira vez. Para trazer as perguntas do servidor para cá, use o link "Exportar" do `/admin`.

### Login do apresentador e do cadastro

Com senha configurada (`HOST_PASSWORD` e `ADMIN_PASSWORD`), quem abre o `/host` ou o `/admin` vê uma tela de login. Se a senha for a mesma para os dois, um único login libera as duas áreas. O acesso vale por 30 dias naquele navegador, e "Sair" encerra o acesso. Os participantes continuam entrando sem senha.

- **Tentativas erradas:** depois de 8 senhas erradas, aquele IP fica bloqueado por 10 minutos.
- **Uso local:** sem senha definida, o `/host` fica aberto e o `/admin` só abre no próprio computador.
- **Trocar a senha:** edite `/opt/quiz/.env` na VPS e rode `deploy/vps/deploy.sh`. Todos os acessos abertos são encerrados.
- **Scripts:** a API do cadastro também aceita `curl -u admin:SENHA`.
- **Teste de navegador contra o servidor protegido:** `URL=https://... HOST_PASSWORD=... npm run test:browser`.
