# Quiz Bíblico ao vivo

Um quiz em grupo e em tempo real. O apresentador libera cada pergunta, os participantes respondem pelo celular e, quando a resposta é revelada, todos veem a explicação com um link para o texto da Tradução do Novo Mundo no jw.org (wol.jw.org).

## Como usar

```bash
npm install
npm start
```

1. No computador ligado à TV ou ao projetor, abra **http://localhost:3000**, escolha **Sou anfitrião** (ou vá direto a `/host`) e crie a sala.
2. Os participantes, **na mesma rede Wi-Fi**, leem o QR code ou abrem o endereço que aparece na tela e digitam o código da sala e o nome.
3. Use **Liberar pergunta → Revelar resposta → Placar → Próxima**. No fim aparece o pódio com a pontuação de todos.

Ao criar a sala, você escolhe quais categorias e dificuldades entram na partida, vendo quantas perguntas estão disponíveis. Também pode marcar "Começar pelas mais fáceis", para a dificuldade aumentar ao longo do jogo.

Para uma partida só sobre uma pessoa da Bíblia, escolha em **"Perguntas sobre"** a opção **"Somente Ezequiel"**, por exemplo. A lista mostra os personagens que têm perguntas marcadas no cadastro.

Para uma partida só sobre um livro, escolha em **"Livro da Bíblia"** a opção **"Somente Gênesis"**, por exemplo. O livro é o da referência de cada pergunta, e dá para combinar com o personagem, as categorias e a dificuldade.

Com um livro escolhido, aparecem **"Do capítulo"** e **"Até o capítulo"**, para uma partida só sobre um trecho, como a leitura da semana.

### Tipos de pergunta

Além da múltipla escolha, há três tipos, que podem ser ligados e desligados em **"Tipos de pergunta"** ao criar a sala:

- **Quem sou eu?** As pistas aparecem uma a uma, da mais difícil para a mais fácil. Com cronômetro, elas aparecem sozinhas ao longo do tempo; sem cronômetro, o apresentador toca em "Mostrar próxima pista". Quem acerta com a 1ª pista ganha o dobro dos pontos, e o bônus vai diminuindo até a última pista, que vale só o acerto. O bônus por rapidez não vale nesse tipo.
- **Ordem dos acontecimentos:** quatro fatos aparecem embaralhados, e cada participante toca neles do primeiro ao último e envia. Só vale se a ordem estiver toda certa. Na revelação aparece a ordem certa e quantos acertaram.
- **Complete o versículo:** um texto conhecido com uma lacuna (`___`), em múltipla escolha.

### Equipes

Em **"Equipes"**, escolha 2, 3 ou 4 equipes e, se quiser, dê um nome a cada uma. Na sala de espera, cada participante toca na sua equipe e pode trocar até o jogo começar. Quem não escolher, ou chegar com o jogo em andamento, entra na equipe com menos gente. A pontuação da equipe é a **média** dos seus participantes, para que uma família pequena possa disputar com uma grande. O placar e o resultado final mostram as equipes e os participantes.

### Para aprender mais

- **"Vamos ler o texto":** depois de revelar a resposta, o apresentador toca nesse botão e a referência aparece em destaque na tela e no celular de todos, com o link para o texto no jw.org, para alguém ler em voz alta.
- **Resumo no fim:** o resultado final mostra as perguntas que o grupo mais errou, com a resposta, a explicação, o link e quantos acertaram, para conversarem juntos. No celular, cada participante vê as perguntas que errou e pode tocar em **"Revisar no modo estudo"**.
- **Modo estudo** (`/estudar`, ou "Quero estudar" na página inicial): a pessoa treina sozinha, sem sala e sem cronômetro, escolhendo livro, capítulos, personagem, dificuldade e tipos. Depois de cada resposta aparecem a explicação e o link. As perguntas erradas ficam guardadas naquele navegador e voltam com mais frequência até serem acertadas; dá também para estudar **só as que errou**.

Também dá para marcar **"Eu libero as alternativas de cada pergunta"**: a pergunta e as alternativas aparecem, mas só podem ser tocadas depois que o apresentador toca em **"Liberar alternativas"**, quando todos já leram. O cronômetro e o bônus por rapidez só começam a contar nesse momento.

Com **"Permitir trocar a resposta"**, o participante pode tocar em outra alternativa até o tempo acabar (sem cronômetro, até o apresentador revelar). Vale a última escolha, e o bônus por rapidez conta a partir dela. Sem essa opção, a primeira resposta é a final.

Cada acerto vale conforme a dificuldade: **Fácil 100, Médio 150 e Difícil 200 pontos**. Com o cronômetro ligado (10, 20, 30 ou 60 s, escolhido ao criar a sala), a resposta certa ganha também um bônus por rapidez de até o mesmo valor (até +200 numa difícil respondida na hora), diminuindo de forma linear até 0 no fim do tempo. Para que todos os acertos valham o mesmo, sem pressa, desmarque **"Bônus por rapidez"** ao criar a sala (o bônus por menos pistas do "Quem sou eu?" continua valendo). Quando o tempo acaba, as respostas são bloqueadas e o apresentador revela quando quiser. Se um participante recarregar a página ou o celular bloquear, ele volta para a partida automaticamente. Se fechar a aba, basta entrar de novo com o mesmo nome para recuperar a pontuação. Cada aba do navegador conta como um participante diferente.

Para hospedar na internet, defina `PUBLIC_URL`, que é o endereço usado no QR code:

```bash
PUBLIC_URL=https://meu-quiz.exemplo.com npm start
```

## Cadastro de perguntas

Abra **http://localhost:3000/admin**. Nessa tela você pode:

- criar, editar e excluir perguntas com 2 a 4 opções (dá para fazer perguntas de verdadeiro ou falso);
- classificar cada pergunta por **categoria** (escolha uma da lista ou digite uma nova) e **dificuldade** (Fácil, Médio ou Difícil), e filtrar a lista por elas;
- escolher o **tipo** da pergunta: múltipla escolha, "Quem sou eu?" (com 2 a 5 pistas, da mais difícil para a mais fácil), ordem dos acontecimentos (3 ou 4 fatos escritos já na ordem certa) ou "Complete o versículo" (com `___` no lugar da parte que falta);
- marcar o **personagem** da pergunta (opcional, ex.: Ezequiel). Basta digitar um nome novo para criar outro personagem, que passa a aparecer como opção ao criar a sala;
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

- `npm test` simula partidas pela API (pontuação, cronômetro, filtros, equipes, tipos de pergunta, resumo do fim e modo estudo). Os testes dos tipos de pergunta e do modo estudo leem as respostas pelo cadastro, que só abre sem senha no próprio computador.
- `npm run test:browser` abre navegadores de verdade, com 5 dispositivos e várias abas, simulando toques humanos simultâneos, recarga de página, volta pelo nome e apresentador em duas abas. Ele usa o Chromium do Playwright (`npx playwright install chromium`) ou o Chrome instalado: `CHROME_PATH=/usr/bin/google-chrome npm run test:browser`.

O servidor registra no terminal as entradas, saídas, reconexões e perguntas de cada sala, o que ajuda a investigar problemas. Para desativar, use `QUIET=1 npm start`.

## Aviso

Este é um projeto pessoal, sem ligação oficial com o jw.org. As perguntas são de autoria própria e os textos bíblicos não são copiados para o app: o app só traz links para o site oficial.

## Hospedar na VPS

Os arquivos ficam em `deploy/vps/`, no mesmo padrão dos outros projetos: Docker na VPS, nginx do servidor na frente, com HTTPS pelo certbot.

1. Crie no DNS um registro **A** do domínio escolhido apontando para o IP da VPS.
2. Primeira vez: `DOMAIN=quiz.seudominio.com deploy/vps/deploy.sh --setup`
   - cria `/opt/quiz/.env` na VPS com `PUBLIC_URL` e uma senha aleatória para o `/admin` (`ADMIN_PASSWORD`, mostrada no fim). Depois você pode trocá-la no `.env`;
   - sobe o contêiner (porta interna 127.0.0.1:8795), configura o nginx com WebSocket e emite o certificado.
3. Atualizações: `deploy/vps/deploy.sh`

As perguntas cadastradas pelo `/admin` no servidor ficam no volume Docker `quiz_dados` e **não** são sobrescritas pelos deploys. O `questions.json` do projeto só é usado para iniciar o volume na primeira vez. Para trazer as perguntas do servidor para cá, use o link "Exportar" do `/admin`.

### Anfitriões e jogadores

A página inicial pergunta **"Sou anfitrião"** ou **"Sou jogador"**. Quem chega pelo QR code de uma sala vai direto para a tela de entrar.

O anfitrião **não precisa de login**: qualquer pessoa cria a sua sala, e várias salas funcionam ao mesmo tempo. Quem controla cada sala é o navegador que a criou. Ele guarda as salas em **"Minhas salas"**, na tela de criar sala, de onde dá para retomar uma sala depois de fechar a aba. Cada aba controla uma sala, então o mesmo anfitrião pode conduzir duas salas em abas diferentes.

Durante o jogo, o anfitrião pode **remover um participante** (✕ ao lado do nome, na sala de espera) e **fechar a entrada** da sala: ninguém novo entra, e quem já estava pode voltar.

Para ninguém abusar da criação de salas, o servidor tem limites, ajustáveis por variável de ambiente:

| Limite | Padrão | Variável |
|---|---|---|
| Salas criadas por IP | 5 a cada 10 min | `ROOMS_PER_IP`, `ROOMS_PER_IP_WINDOW_MS` |
| Salas ativas no servidor | 200 | `MAX_ROOMS` |
| Sala sem participantes é apagada após | 30 min | `EMPTY_ROOM_TTL_MS` |
| Participantes por sala | 100 | `MAX_PLAYERS` |

Qualquer sala parada há 6 horas também é apagada. Sem `PUBLIC_URL` (uso local), o próprio computador que roda o servidor não entra no limite por IP. Nomes de participantes passam por um filtro básico de palavrões.

### App instalável (PWA)

O site pode ser instalado no celular e no computador como um app, com ícone próprio e em tela cheia:

- **Android e computador (Chrome/Edge):** botão **"Instalar o app"** na página inicial, ou o menu do navegador.
- **iPhone/iPad (Safari):** Compartilhar → **Adicionar à Tela de Início**. A página inicial mostra essa instrução.

O jogo é ao vivo e precisa de internet. Sem conexão, o app mostra uma página "Sem conexão" e recarrega sozinho quando a internet volta. O service worker (`public/sw.js`) não guarda as telas do jogo em cache, então cada deploy chega a todos na hora.

- **Ícones:** desenhados em `scripts/make-icons.js`. Para mudar, edite o SVG ali e rode `node scripts/make-icons.js`, que gera os PNGs em `public/icons/`.
- **Privacidade:** a página `/privacidade` explica quais dados o app usa. As lojas de apps exigem esse link.

### Login do cadastro

Com `ADMIN_PASSWORD` configurada, quem abre o `/admin` vê uma tela de login. O acesso vale por 30 dias naquele navegador, e "Sair" encerra o acesso.

- **Tentativas erradas:** depois de 8 senhas erradas, aquele IP fica bloqueado por 10 minutos.
- **Uso local:** sem senha definida, o `/admin` só abre no próprio computador.
- **Trocar a senha:** edite `/opt/quiz/.env` na VPS e rode `deploy/vps/deploy.sh`. Todos os acessos abertos são encerrados.
- **Scripts:** a API do cadastro também aceita `curl -u admin:SENHA`.
- **Instalações antigas:** a variável `HOST_PASSWORD` no `.env` deixou de ser usada e pode ser apagada.
