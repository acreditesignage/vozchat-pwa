# VozChat — PWA com chat, fotos, vídeos e mensagens de voz

Aplicativo instalável para iPhone, Android e computador. Chat em tempo real via Server-Sent Events (SSE), envio de textos e áudios com `MediaRecorder`, conversas privadas por convite, conta com senha e histórico persistente.

## Executar localmente

Requisitos: Node.js 20 ou superior. Nenhuma dependência externa.

```bash
npm start
```

Acesse http://localhost:3000 em seu computador. Crie duas contas em navegadores diferentes para testar as mensagens em tempo real. O microfone funciona em `localhost` ou em um endereço com HTTPS.

## Publicar no Railway

1. Crie um repositório para estes arquivos; crie um serviço independente no Railway a partir dele (Dockerfile detectado automaticamente).
2. Defina a variável `DATA_DIR=/data`.
3. Anexe um Railway Volume no caminho `/data` para manter contas, conversas e áudios após reinícios/deploys.
4. Gere um domínio HTTPS no Railway e use-o para instalar o PWA e utilizar o microfone nos celulares.
5. Use **uma instância** do serviço. O banco JSON e os eventos SSE não são adequados para múltiplas réplicas sem banco externo e pub/sub.

## Lives e vídeos curtos

Use `/evangelho` para experimentar o novo feed e `/chat` para abrir as conversas. `EVANGELHO_ENABLED=1` torna o feed a entrada padrão em `/app`. Os convites e as notificações do chat continuam usando seus links existentes.

- Lives em produção usam LiveKit Cloud, com `LIVEKIT_URL`, `LIVEKIT_API_KEY` e `LIVEKIT_API_SECRET`. O serviço revoga tokens de quem sai do palco. `EVANGELHO_STAGE_LIMIT` define o número de pessoas no palco, incluindo o anfitrião. O valor inicial é 8.
- Em produção, configure `EVANGELHO_S3_ENDPOINT`, `EVANGELHO_S3_BUCKET`, `EVANGELHO_S3_ACCESS_KEY` e `EVANGELHO_S3_SECRET_KEY` para publicar vídeos. `EVANGELHO_S3_REGION` tem padrão `auto`. Endereços de bucket por subdomínio são o padrão. Use `EVANGELHO_S3_PATH_STYLE=1` para servidores que usam o nome do bucket no caminho. Em desenvolvimento, o app pode guardar os arquivos no `DATA_DIR` local. O contêiner inclui FFmpeg e ffprobe para validar e normalizar os vídeos.
- A biblioteca traz três faixas instrumentais originais do VozChat, empacotadas com o aplicativo para ficarem disponíveis no estúdio desde a instalação. O texto da **Bíblia Livre** é de Diego Santos, Mario Sérgio e Marco Teles, © 2018, [CC BY 3.0 Brasil](https://creativecommons.org/licenses/by/3.0/br/). O app usa a [edição distribuída pelo eBible.org](https://ebible.org/find/details.php?id=porbr2018), com o texto de cada versículo preservado e referências exibidas em português.

## Funcionalidades

- Login/cadastro com senha protegida por `scrypt` e sessão em cookie `HttpOnly, SameSite=Strict, Secure` sobre HTTPS.
- Convites por link aleatório longo; acesso a mensagens e áudios restrito aos membros da conversa.
- Mensagens de texto e áudio entregues em tempo real, histórico salvo no diretório de dados.
- Gravação no navegador, player nativo, cancelamento de gravação, duração máxima 90 segundos, 12 MB por áudio.
- Botão **+**: abrir câmera do celular, escolher imagens, vídeos ou documentos; até cinco arquivos por envio e 25 MB por arquivo.
- Pré-visualização antes do envio, fotos e vídeos exibidos na conversa, anexos para download apenas por participantes.
- Seletor de emojis incorporado à barra de mensagem.
- Layout responsivo, instalação como PWA, shell disponível offline (envio requer rede).
- API de saúde `/api/health`.

## Limitações e cuidados

- Arquivos passam por validação de extensão e MIME, mas **não há antivírus automático**. Não abra anexos suspeitos.
- **Não possui criptografia de ponta a ponta**. O operador do servidor pode acessar conteúdo armazenado.
- Convites são portadores de acesso: qualquer pessoa com o link pode entrar, então compartilhe somente com participantes confiáveis.
- Não usar para dados clínicos sensíveis sem revisão de segurança, controle granular de acesso, auditoria, retenção, LGPD e adequação operacional.
- Banco JSON local é indicado para **piloto e equipe pequena**. Para escalar, migrar para PostgreSQL, storage de objetos, fila/pubsub e antispam.
- O app não envia notificações push em segundo plano. SSE entrega mensagens em tempo real enquanto a página está aberta.
- O armazenamento precisa de volume persistente; sem isso os dados podem sumir ao republicar.

## Testes

```bash
npm test
```

`tests/smoke.test.js` faz um fluxo real de cadastro, conversa, convite, mensagens, autorização e áudio.

### Atalho para Windows

Depois de extrair o ZIP, dê duplo clique em `iniciar-windows.bat` (com Node.js instalado). Uma janela do servidor abrirá e o navegador será iniciado em `http://localhost:3000`.

## Publicar no Render (teste)

1. Crie um repositório dedicado no GitHub e envie os arquivos desta pasta para a raiz dele.
2. No Render, use New > Blueprint e selecione esse repositório, ou New > Web Service (runtime Node, build: `npm install --omit=dev`, start: `npm start`).
3. O arquivo `render.yaml` define o serviço gratuito e `/api/health` para teste.
4. **Aviso:** no serviço Free, o banco JSON e os áudios no disco local **não são persistentes**. Contas, áudios e mensagens podem ser perdidos após reinício/redeploy. Use somente para demonstração até implementar banco e storage duráveis.
5. Não usar para mensagens médicas ou prontuários sem revisão de privacidade e segurança.

## Correção de login e persistência
As contas, sessões, mensagens e anexos passam a ser guardados em PostgreSQL quando DATABASE_URL está configurada.
Em produção NODE_ENV=production, o aplicativo recusa iniciar sem DATABASE_URL; isso evita criar novos cadastros que seriam apagados no reinício.
O banco gratuito Render vence em 22/11/2026. Antes disso, migrar para armazenamento durável e configurar backup.
Nenhum segredo deve ser enviado ao GitHub. Configure a URL interna no Render > VozChat > Environment > DATABASE_URL.
Para validar, visite /api/health e procure storage=postgres; crie conta, saia, faça login e confirme após reiniciar o serviço.
As contas já perdidas em deploys anteriores não são recuperadas automaticamente.
