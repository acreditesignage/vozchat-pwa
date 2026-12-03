# VozChat para pregações ao vivo e vídeos curtos

## Experiência

O VozChat passa a abrir em um feed vertical para descobrir pregações ao vivo e vídeos curtos publicados pela comunidade. O aplicativo continua instalável como PWA e usa as contas e os perfis que já existem. Quem usa o chat pode acessá-lo pela navegação secundária.

1. Sem sessão, a tela de boas-vindas leva para o cadastro após três segundos. Os botões **Criar conta** e **Entrar** ficam disponíveis desde o início. Com sessão, o app abre no feed. Quando alguém abre um link de convite, o app guarda o destino durante o cadastro ou login e abre a transmissão em seguida.
2. O feed reúne lives ativas e vídeos curtos, com filtros **Tudo**, **Ao vivo** e **Vídeos**. Ao deslizar para outro item, o anterior para de tocar e libera a conexão de vídeo. Numa primeira versão, a ordem é por recência e os perfis exibem a live ativa e os vídeos publicados pelo titular.
3. Qualquer pessoa com conta pode iniciar uma live pelo perfil ativo e compartilhar o link. Cada transmissão tem sua própria sala. Vários anfitriões podem transmitir ao mesmo tempo, e uma sala encerrada sai do feed.
4. O link da live e o feed abrem a sala no modo espectador. Quem está assistindo pode pedir para participar. O anfitrião pode chamar e aprovar vários convidados durante a transmissão. Cada convidado aceita e escolhe se quer ativar câmera e microfone. O anfitrião pode silenciar um convidado, devolvê-lo à plateia ou encerrar a live. O limite simultâneo segue a capacidade configurada no serviço de vídeo. Ao atingir o limite, o app mantém a pessoa na plateia e explica que o palco está cheio.
5. No perfil, **Publicar vídeo** aceita um vídeo da galeria, com legenda opcional. Como ponto de partida, os vídeos têm até 90 segundos. O autor pode apagar os próprios vídeos. A interface mostra envio, processamento e falha, e só publica depois de validar o arquivo. O vídeo curto é uma publicação própria, feita a partir da galeria.

## Mesa de transmissão

- **Câmera e voz.** O anfitrião pode testar as permissões e ver a prévia antes de iniciar. Durante a live, controla câmera, microfone e convidados.
- **Música.** O anfitrião encontra faixas próprias ou licenciadas para transmissão em um catálogo pesquisável, com filtros para músicas e fundos instrumentais. Pode tocar, trocar, pausar e regular o volume independentemente da fala. O áudio é misturado à voz do anfitrião e publicado na live. O público recebe o som resultante, e os controles da faixa ficam no estúdio. A primeira versão depende de um catálogo autorizado fornecido para o projeto.
- **Bíblia.** O anfitrião procura por livro, capítulo, versículo ou referência abreviada. Escolhe uma passagem, confere a prévia e usa **Mostrar na live**. O público vê texto, referência e tradução na tela, inclusive se entrar depois. **Retirar da tela** fecha a passagem sem interromper o vídeo. A versão inicial usa uma tradução em português autorizada para esse uso.

## Abordagens consideradas

- **Convite único para a live, com participação aprovada dentro da sala.** É o fluxo recomendado para combinar feed, compartilhamento fácil e convidados durante a pregação. Todos entram como espectadores e o anfitrião controla quem pode transmitir.
- **Convites separados para assistir e para participar.** Identificam de antemão o papel do destinatário, com mais de um tipo de link para cada live. O convite único atende melhor à entrada pelo perfil, pelo feed e pelos compartilhamentos.
- **Reaproveitar o PWA com áreas próprias para feed, perfil e estúdio.** O código existente já cobre cadastro, sessões, perfis e chamadas com LiveKit. Essa abordagem mantém um login e um aplicativo instalado. Um app separado exigiria uma segunda entrada e integração de contas. A chamada privada existente continua sendo um fluxo próprio.

## Implementação e verificação

O servidor cria uma sala LiveKit para cada live e valida os papéis ao emitir o token. Espectadores recebem permissão de assinatura. Anfitrião e convidados aprovados recebem permissão de publicação, e retirar alguém do palco revoga a publicação mesmo com a sessão aberta. Convites e pedidos pertencem à sala e à pessoa autenticada. Encerrar a transmissão invalida o ingresso e fecha a sala. O PostgreSQL guarda metadados de lives, convites, vídeos e o versículo atual. Os arquivos de vídeo e música ficam em armazenamento de objetos, com envios e acesso autorizados pelo servidor. As credenciais permanecem no servidor.

- Cada perfil pode manter uma única live aberta. Se o anfitrião perder a conexão, o app oferece uma janela inicial de 60 segundos para voltar. Ao fim da janela, o servidor encerra a sala e a retira do feed.
- O servidor usa tokens de curta duração e verifica o papel atual ao admitir reconexões. Antes do lançamento, o teste de retirada do palco deve provar que um token emitido anteriormente perde a permissão de publicação, inclusive quando o convidado tenta voltar.
- O vídeo curto é processado antes de aparecer no feed. O servidor valida duração e conteúdo e produz uma cópia em MP4, com vídeo H.264 e áudio AAC, para reprodução em iPhone e Android.

A entrega começa com feed, cadastro com retorno ao convite e uma live testada entre anfitrião, convidado e espectador. Em seguida entram a Bíblia, o áudio de fundo e a publicação de vídeos curtos. O lançamento prevê testes de duas lives simultâneas, ingresso por link antes do cadastro, promoção e retirada do palco, sincronização de versículos para quem chega depois, música e fala com volumes independentes, publicação e exclusão de vídeo, e navegação no PWA em iPhone e Android. O ambiente de teste valida esses fluxos antes de atualizar a produção no Railway.

O vídeo ao vivo precisa de um projeto LiveKit configurado. A publicação de vídeos depende de armazenamento de objetos. O catálogo musical e a tradução bíblica dependem de fontes autorizadas. Esses itens serão configurados fora do repositório ou incluídos como conteúdo autorizado, conforme a natureza de cada um.
