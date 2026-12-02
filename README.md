# Portal de clientes · Digital Galaxy

Portal onde cada cliente acompanha o planejamento de marketing da sua marca: calendário de conteúdos, aprovações, pedidos de ajuste, observações e ideias. Endereço previsto: **https://painel.digitalgalaxy.com.br**.

O projeto tem duas partes, publicadas juntas pelo GitHub Pages:

| Parte | Endereço | Pasta | Situação |
|---|---|---|---|
| **Portal do cliente** | `painel.digitalgalaxy.com.br` | `site/` | Cada cliente entra com usuário e senha e vê o calendário com os conteúdos que a agência liberou |
| **Painel da agência** | `painel.digitalgalaxy.com.br/admin/` | `site/admin/` | Clientes e conteúdos no banco Supabase. Acesso só com usuário e senha da equipe |

A pasta `admin/` tem as ferramentas que rodam **só no computador da agência** (criar usuários, prévia local, verificação do banco). Ela não é publicada.

## Painel da agência

### Entrar

Abra `https://painel.digitalgalaxy.com.br/admin/` e entre com o usuário e a senha. O usuário é um nome (ex.: `admdg`), sem e-mail. "Sair", no topo, encerra a sessão. A sessão dura enquanto for usada; se a senha for trocada ou o usuário removido, ela acaba na próxima renovação (até 1 hora).

### Acesso dos clientes ao portal (pelo painel)

Na seção **Clientes**, cada cartão tem o bloco **Acesso ao portal**:

- **Criar acesso ao portal:** usuário (sugerido pelo identificador do cliente) e senha (digite ou use **Gerar senha**). Ao salvar, o painel mostra endereço, usuário e senha uma única vez, com o botão **Copiar dados de acesso** para enviar ao cliente. A senha não fica guardada no painel.
- **Trocar senha** e **Remover** (com confirmação) para cada login do cliente.

Isso passa pela função `supabase/functions/acesso-cliente` (Supabase Edge Function). Ela guarda a chave secreta no servidor, confere a cada pedido que quem chama é da equipe (`agency_members`) e só mexe em logins de **cliente**: nunca cria, altera ou remove usuários da equipe. Aceita pedidos só do site (`painel.digitalgalaxy.com.br`) e da prévia local.

### Início, comentários e avisos

Ao entrar, o painel abre no **Início**, o centro de controle: indicadores no topo (atrasadas, vencem logo, com o cliente, em produção e publicados no mês; cada um leva para onde se resolve), **Precisam de atenção**, **Minhas demandas**, **Próximas publicações** (7 dias) e **Atividade recente**. Cada um vê só os clientes liberados para ele.

No detalhe de cada conteúdo há **Comentários da equipe** (o cliente nunca vê): digite **@** para chamar alguém da equipe que enxerga aquele cliente. O **sininho** no topo avisa quando alguém te coloca como responsável, te menciona, comenta numa demanda sua ou quando o cliente pede ajuste (sem responsável, avisa os administradores); clicar abre o conteúdo e marca como lido. Os avisos nascem no banco (gatilhos da migração `20261115120000_comentarios_e_avisos.sql`) e cada pessoa só lê os próprios.

Ações secundárias das linhas de conteúdo (lista) e dos cartões de lote (Aprovações) ficam no menu **⋯**; excluir sempre pede confirmação e diz o que some junto.

### Calendário de conteúdos e o painel no celular

A aba **Conteúdos** abre no **calendário do mês** (também **Semana**, **Dia**, **Quadro** e **Lista**; a escolha fica guardada no navegador). Cada etiqueta tem a bolinha da cor do cliente, horário e título, e a cor do alerta: verde concluído, azul em produção, amarelo prazo em até 3 dias, vermelho até 1 dia sem aprovação ou atrasado, roxo com o cliente, cinza não iniciado (vale o prazo mais próximo entre o interno e a publicação; regra em `site/admin/js/domain/deadlines.js`). Clicar abre o conteúdo; arrastar para outro dia muda a data (só quem pode editar; o banco confere); o "+" do dia cria já com a data. A seleção em massa fica na Lista. O **Quadro** (Kanban) mostra o mês em colunas pelas etapas de produção (não iniciado, em produção, pronto para agendar, agendado, publicado): arrastar o cartão muda a etapa (no celular, pelo seletor do cartão). No topo, **Precisam de atenção** junta os atrasados e os que vencem logo (dos últimos 90 dias até o limite do amarelo), respeitando o filtro de cliente e de responsável. O administrador muda os dias do amarelo e do vermelho em **Ajustar prazos das cores** (abaixo do calendário); vale para toda a equipe (tabela `agency_settings`, migração `20261114120000_ajustes_de_alerta.sql`).

No celular o painel vira aplicativo: menu fixo embaixo (até 4 seções + **Mais**), botão flutuante para a ação principal, filtros recolhidos em **Filtros**, janelas que sobem de baixo com os botões sempre visíveis, e o mês com pontinhos: tocar no dia mostra a agenda dele.

### Equipe, perfis e demandas (pelo painel)

Na seção **Equipe** (só administradores), **Nova pessoa** cria o acesso de um colaborador: nome, função, e-mail de contato (opcional), usuário e uma senha gerada (mostrada e copiada uma única vez). Perfis:

- **Administrador:** acesso completo (clientes, equipe, aprovações, exclusões).
- **Colaborador:** vê só os clientes liberados (ou todos), edita **só as próprias demandas** ou **todos os conteúdos** desses clientes, e só envia para aprovação se tiver essa permissão. Não cria nem exclui clientes, não exclui conteúdos e não vê a área Equipe.

Cada cartão mostra a carga (em aberto e atrasadas), **Ver demandas**, **Editar**, **Nova senha** e **Desativar/Reativar** (a pessoa sai na hora e não entra mais; histórico e demandas ficam). Ninguém desativa ou rebaixa a si mesmo e sempre sobra um administrador.

No conteúdo, o bloco **Tarefa** tem responsáveis (um ou mais), **prazo interno** e **prioridade**; a lista mostra quem é o responsável, o prazo e a prioridade, e o filtro **Responsável** separa a carga de cada um. **Demandas** reúne o que é seu (atrasadas, hoje e amanhã, próximos 7 dias, mais adiante), com a etapa de produção mudável ali mesmo; o número no menu conta as atrasadas e as de hoje/amanhã. O detalhe do conteúdo traz o **histórico** (quem criou, atribuiu, mudou prazo, prioridade, produção e aprovação).

Tudo isso é conferido pelo banco (RLS, funções e gatilhos), não só escondido na tela.

### Gestão de demandas (quadro Kanban)

A seção **Demandas** é o quadro de trabalho da equipe, separado do calendário de conteúdos. Colunas padrão: **A fazer, Em andamento, Em revisão, Aguardando outra pessoa, Aguardando cliente, Ajustes solicitados e Concluído**. O administrador renomeia, muda a cor, a ordem, esconde e cria colunas em **Colunas**, mas cada coluna fica ligada a uma das 7 etapas oficiais (o relatório e as regras usam a etapa, não o nome), e não dá para apagar a única coluna de uma etapa.

- **Card compacto:** etiquetas, título, cliente (ou "Interno"), entrega, prioridade alta/urgente, subtarefas concluídas e responsáveis. Clicar abre o painel lateral.
- **Arrastar** o card entre colunas grava a etapa; dentro da coluna, a ordem.
- **+ Nova demanda** (ou a tecla **N**) abre a criação rápida: título, cliente, entrega (dia e hora), responsáveis (só aparece quem enxerga aquele cliente), descrição e etiquetas. **+ Adicionar demanda** no pé de cada coluna cria já naquela etapa.
- **Painel da demanda:** tudo editável ali mesmo e salvo sozinho ("Salvo ✓"): etapa, responsáveis, entrega, prioridade, etiquetas, cliente, projeto, descrição; mostra o histórico (quem criou, mudou etapa, prazo, prioridade, responsáveis). Menu **⋯**: duplicar, arquivar/restaurar (quem criou ou o administrador) e excluir de vez (só administrador, com confirmação).
- **Filtros:** cliente (ou só internas), pessoa ("Só as minhas"), projeto, etiqueta e busca; ficam guardados no navegador.
- **Demanda interna** (sem cliente): só quem criou, os responsáveis e os administradores enxergam.
- **Ligada ao conteúdo:** ao cadastrar um conteúdo, **Criar demanda de produção** (marcado) cria a demanda junto, com o mesmo cliente, responsáveis e prazo. Quando o cliente pede ajuste, a demanda vai sozinha para **Ajustes solicitados**; quando aguarda o cliente, para **Aguardando cliente**; com o conteúdo final aprovado, para **Concluído**. Conteúdos antigos não ganham demanda automaticamente.
- **Subtarefas e delegação:** no painel da demanda, **+ Nova subtarefa** com responsável (só quem enxerga o cliente) e entrega. Entregar uma subtarefa para alguém não troca o responsável da demanda; quem recebe é avisado no sininho, e quem criou a demanda (e os responsáveis dela) é avisado quando a subtarefa é concluída. Marcar a caixinha conclui.
- **Checklist** em cada demanda ou subtarefa; o card mostra o progresso (ex.: 1/2), as subtarefas e quantos comentários há.
- **Comentários da demanda** (só a equipe vê, nunca vão para o cliente): **@menção** (só aparece quem enxerga a demanda), **Responder**, **Editar** o próprio (fica "editado" e o texto anterior guardado) e **Apagar** (autor ou administrador; some o texto, fica o registro). O **Histórico** (só eventos automáticos) fica fechado no fim do painel e só abre quando a pessoa toca; vale também para o detalhe do conteúdo.
- **Etiquetas:** o administrador renomeia, troca a cor, arquiva e cria em **Etiquetas**; qualquer pessoa cria uma nova pelo painel da demanda (**Nova etiqueta**). Arquivada some das escolhas e continua nas demandas que já têm.
- **Avisos** (sininho): demanda passada para você, menção, comentário numa demanda sua e subtarefa concluída; clicar abre a demanda.
- **Minhas demandas:** tudo o que está com a pessoa num lugar só (demandas e subtarefas do quadro e conteúdos do calendário), por prazo: atrasadas, hoje e amanhã, próximos 7 dias, mais adiante, sem data. Demanda recém-passada aparece marcada como **Nova** até ser aberta; a etapa muda ali mesmo. Conteúdo com demanda de produção aparece uma vez só (como a demanda, com o atalho "Ver o conteúdo"). O cartão **Minhas demandas** do Início segue a mesma regra.
- **Chega na hora:** quem recebe uma demanda vê aparecer sozinho (sem recarregar) em Minhas, no Início e no contador do menu, com um aviso na tela. O painel confere a cada 20 s, na hora em que a pessoa volta para o app e, com o aviso no celular ativado, no instante em que o aviso chega.
- **Edição ao mesmo tempo:** cada demanda tem versão; se outra pessoa salvou antes, o painel avisa e recarrega a versão nova, sem gravar por cima.

Tudo conferido no banco (migração `20261116120000_gestao_de_demandas.sql`): colaborador só vê e cria demandas dos clientes liberados, só coloca como responsável quem enxerga o cliente, e não mexe em colunas nem etiquetas oficiais.

### Pedido de edição de vídeo (pasta do Drive → editor → aprovação)

Para mandar material bruto e o que editar para o editor de vídeo, sem se perder em mensagens:

- **Onde pedir:** em **Demandas → Pedido de edição**, ou no detalhe de um conteúdo do calendário (**Pedido de edição**), que já traz o título, o cliente, o formato e o roteiro, e marca a entrega para a véspera da publicação.
- **O pedido:** título, cliente, **editor** (o painel lembra o último), **link da pasta do Google Drive** (obrigatório; só `https://`), formato (9:16, 4:5, 1:1, 16:9), duração, **o que fazer**, vídeo de referência (opcional), entrega (dia e hora) e um checklist pronto (cortes, legendas, trilha, cor, letreiros, exportar no formato, revisar). Vira uma demanda com a etiqueta **Edição**, que chega na hora em Minhas do editor (e no celular, se ele ativou os avisos).
- **Rodadas:** o editor abre a pasta, edita e cola o **link do vídeo pronto** em **Entregar** (com observação opcional) → a demanda vai para **Em revisão** e quem pediu é avisado. Quem pediu **Aprova** (→ Concluído) ou **Pede ajuste** escrevendo os pontos → abre a rodada 2, a demanda vai para **Ajustes solicitados** e o editor é avisado. O painel mostra todas as rodadas (o que foi pedido, a entrega, a decisão) e o card mostra a rodada atual (R1, R2…).
- **Quem pode:** só o editor responsável (ou o administrador/quem criou, se não houver responsável) entrega; só quem pediu, o administrador ou quem edita o cliente aprova ou pede ajuste. Os links nunca vão para o cliente. Tudo conferido no banco (migração `20261119120000_pedido_de_edicao.sql`: funções `edit_deliver` e `edit_review`; tabela `task_rounds` só para leitura).

### Financeiro da agência (Fase A: base)

Menu **Financeiro**, só para o administrador (gerencia) e para quem tiver o acesso **Só consulta** (definido em Equipe → Editar → Financeiro). Para o resto da equipe o menu não aparece e o banco não entrega nada.

- **Lançamentos:** receitas e despesas do mês, contadas pelo **vencimento** (caixa) ou pela **competência** (mês a que pertencem); filtros por tipo, situação, categoria, conta, cliente e busca (ficam no endereço). Totais do mês: receitas, despesas, resultado e vencido.
- **Recebimento/pagamento** pode ser parcial; o painel não deixa passar do que falta. Ao lançar dá para marcar "Já recebi/Já paguei". Registrar **não faz nenhuma transferência**: é só o controle.
- **Nada se apaga:** lançamento é **cancelado** e recebimento/pagamento é **estornado**, sempre com motivo; lançamento com recebimento ativo só é cancelado depois do estorno. Tudo fica no **Histórico** (quem fez e quando).
- **Contas:** saldo = saldo inicial + entradas − saídas registradas. Enquanto o saldo inicial não for informado, o painel avisa que o saldo mostra só a movimentação. Não se guarda número de conta, agência ou cartão. A data de **início do histórico** também fica nesta aba.
- **Categorias** (só administrador): criar, renomear e desativar (as desativadas somem dos formulários; os lançamentos antigos continuam com elas).
- **Mensalidades** (aba Mensalidades): cadastro da mensalidade de cada cliente (valor, dia do vencimento — 29 a 31 viram o último dia nos meses curtos —, mês de início e, se houver, de fim; pode pausar). Todo mês, "Lançar agora" cria a receita recorrente de cada mensalidade do mês; lançar de novo não duplica. Na lista: situação de cada cliente (não lançada, a receber, vencida, recebida, em parte), botão "Recebeu" para registrar o recebimento (pode ser parcial), resumo do mês (recorrente, recebido, a receber, vencido) e os clientes ativos sem mensalidade. Mudar o valor vale para os meses ainda não lançados; mês lançado e cancelado não volta sozinho.
- **Metas** (aba Metas): você define o valor; o realizado vem dos lançamentos. Tipos: faturamento, resultado (receitas − despesas), teto de despesas, teto de gasto por categoria e clientes ativos; por mês ou por ano; contando por competência ou pelo caixa. Cada meta mostra quanto falta (ou quanto ainda cabe no teto), o ritmo até o fim do período e o que já está lançado mas ainda não aconteceu. "Repetir as metas de <mês anterior>" copia as metas do mês anterior; "Mês a mês" mostra meta × realizado no ano. Meta não se apaga: desativa.
- **Limite do MEI** (aba Metas): o administrador informa o teto do ano (em branco = não acompanha); o painel mostra quanto do faturamento lançado no ano já foi usado, com aviso a partir de 80%. Categorias marcadas como fora do faturamento (ex.: "Reembolso recebido") não contam. É estimativa: confirme com o contador.
- **Como funciona:** migração `20261121120000_financeiro_base.sql`. Valores em **centavos** (`bigint`); status e saldos calculados nas visões `fin_entries_view` e `fin_account_balances` (com a RLS de quem consulta); gatilhos impedem baixa acima do valor, edição de baixa, mudança em lançamento cancelado, cancelamento com baixa ativa e gravação por cima de versão antiga; cada envio tem `request_id` único (clique duplo não duplica); trilha em `fin_audit`.

### Painel novo: menu lateral, Dashboard, Clientes (CRM) e financeiro ampliado (30/11/2026)

Menu lateral fixo (recolhível: só os ícones; no celular abre pelo ☰), busca global no topo, tema claro/escuro (botão da lua/sol ou Configurações → Aparência; vale para o aparelho), sino e conta. Identidade do painel: roxo #13073B, destaques em roxo claro e lilás, fonte Inter, cantos de 12px. O portal do cliente não mudou.

- **Dashboard** (quem vê o financeiro abre aqui): faturamento do mês, a receber, despesas, lucro previsto, clientes ativos e inadimplentes; gráfico de entradas × despesas dos últimos 6 meses (com "Ver em tabela"); próximos vencimentos (7 dias) separando a receber e a pagar; pagamentos atrasados em vermelho, com "Cobrar no WhatsApp" e "Recebido/Pago".
- **Clientes (CRM):** tabela ou Kanban por etapa (Lead → Proposta enviada → Negociação → Cliente ativo → Pausado → Encerrado; arrastar e soltar ou "Mover para" no cartão). Filtros por etapa, serviço, dia de vencimento e pagamento (inadimplentes, vence em até 5 dias, em dia). Coluna "Próximo pagamento" com selo verde/amarelo/vermelho. Ficha do cliente com **Resumo** (dados, próximo pagamento, mensalidade, acesso ao portal, conteúdos e identidade para artes), **Financeiro** (todas as cobranças e o total já pago), **Histórico** (anotações, reuniões, ligações com data e autor) e **Arquivos e contrato** (PDF, imagem, Word, Excel; até 20 MB; links de 10 minutos). Encerrado = inativo no portal.
- **Cadastro com mensalidade:** ao salvar um cliente com valor mensal e dia de vencimento (só quem gerencia o financeiro vê esses campos), as cobranças mensais entram sozinhas em Entradas (mês atual e o próximo; os seguintes entram conforme os meses passam).
- **Entradas e Despesas:** cada lançamento novo é **À vista**, **Parcelado** (valor total ou da parcela, quantidade e data da 1ª; o painel mostra a prévia e cria "Parcela 1/10", "2/10"… com vencimento e situação próprios; a sobra de centavos vai na última) ou **Recorrente** (todo mês, sem fim ou até um mês). "Recebido/Pago" em cada linha registra o valor que falta, hoje. Exportar baixa um CSV que abre no Excel.
- **Parcelamentos:** cada compra/venda parcelada com parcelas pagas/total (barra), total, quanto falta e a próxima. Ao abrir: todas as parcelas, marcar cada uma como paga, editar uma (abrindo a parcela) ou "Editar parcelas" (esta e as próximas sem pagamento), "Quitar antecipadamente" e "Excluir parcelas" (cancela as em aberto, com motivo; as pagas ficam no histórico).
- **Visão geral:** saldo do mês (recebido − pago), previsto × realizado, projeção dos próximos 6 meses (parcelas e recorrências), filtros e a lista com "Recebido/Pago"; abas Metas, Contas e Categorias.
- **Calendário de pagamentos:** mês com o que entra (verde) e o que sai (vermelho) em cada dia; tocar no dia lista os lançamentos.
- **Contratos e serviços:** mensalidades dos clientes, despesas recorrentes (assinaturas) e serviços de cada cliente. **Relatórios:** entradas e despesas por categoria, faturamento por cliente e mês a mês (mês ou ano), com exportação.
- **Avisos no sino:** cobrança de cliente vencendo em até 3 dias, vencendo hoje e atrasada; despesa ou parcela vencendo; na atrasada, "Cobrar no WhatsApp" abre o wa.me com a mensagem "Olá {nome}, tudo bem? Passando para lembrar do pagamento de {valor} com vencimento em {data}."
- **Como funciona:** migração `20261130120000_crm_e_parcelamentos.sql` (campos de CRM e etapa em `clients`, `client_notes`, `client_files` + bucket `client-files`, `fin_installment_groups`, forma de pagamento e parcela em `fin_entries`, recorrência também de despesas em `fin_contracts`, funções `fin_create_installments`, `fin_installments_edit/settle/cancel`, `fin_generate_until`, `fin_contract_apply` e a visão `fin_installment_summary`). Mesmas regras do financeiro: só o administrador grava, o sócio só consulta, o resto da equipe não vê valores; nada é apagado.

### Avisos no celular (notificações push)

O painel pode ser instalado como aplicativo (ícone na tela de início) e mandar os avisos do sininho para o celular ou computador, mesmo com o painel fechado. Cada pessoa ativa no próprio aparelho: **sininho → Ativar avisos neste aparelho** (o navegador pede a permissão e chega um aviso de teste).

- **Android / computador (Chrome, Edge):** é só ativar.
- **iPhone (iOS 16.4+):** a Apple exige o painel na Tela de Início: no Safari, Compartilhar → "Adicionar à Tela de Início", abrir pelo ícone e ativar.
- **O que chega:** demanda ou subtarefa passada para você, menção, comentário numa demanda sua, subtarefa concluída, pedido de ajuste do cliente, **entrega nas próximas 24 h** e **demanda atrasada** (os dois últimos saem de hora em hora, das 8h às 20h, uma vez por prazo). Tocar no aviso abre o painel direto no item (o login continua sendo exigido).
- **Privacidade:** o aviso leva só um resumo curto e vai cifrado para o aparelho; sair do painel desliga os avisos daquele aparelho; outra pessoa que entrar no mesmo aparelho não herda os avisos. **Desativar** e **Enviar um teste** ficam no mesmo lugar. O cliente nunca recebe nada disso.
- **Como funciona:** migração `20261118120000_avisos_no_celular.sql` (aparelhos em `push_subscriptions`; gatilho em `notifications` chama, via `pg_net`, a função `supabase/functions/avisos-push`, que envia uma vez só; avisos de prazo por `pg_cron`). A chave de envio (VAPID) é gerada pela função e fica só no Vault do banco, junto com o segredo do gancho (que nunca sai de lá: cada chamada leva um código de uso único, próprio daquele aviso): nada disso vai para o site, para o repositório nem precisa ser digitado por ninguém. Publicar a função: `supabase functions deploy avisos-push --no-verify-jwt`.

### Criar usuários da equipe (e, se preferir, de clientes) pelo computador

Só pelo computador da agência, com a chave secreta em `admin/.env`. Requer Node 22.12 ou mais novo, sem dependências para instalar.

```bash
cp admin/.env.example admin/.env      # uma vez; cole a chave secreta (Supabase → Project Settings → API Keys → Secret key)
node admin/equipe.mjs criar           # novo usuário da EQUIPE (painel da agência)
node admin/equipe.mjs criar-cliente   # login de um CLIENTE no portal (escolhe o cliente da lista)
node admin/equipe.mjs senha           # troca a senha (também serve para "esqueci a senha")
node admin/equipe.mjs listar          # equipe e clientes com acesso, e o último acesso de cada um
node admin/equipe.mjs remover         # apaga o usuário (perde o acesso)
node admin/equipe.mjs verificar       # confere se o cadastro aberto está desligado
```

A senha é digitada sem aparecer. Usuários da equipe só são criados por aqui.

Senhas: pelo menos 6 caracteres, sem conter o nome do usuário. Ficam guardadas só no Supabase, criptografadas. **Nunca** envie o `admin/.env` para o GitHub nem cole a chave secreta ou senhas em chats ou páginas.

### Conferir o banco e a proteção

```bash
node admin/verify.mjs
```

Cria um cliente e um conteúdo de teste, consulta, edita, filtra e exclui (apaga tudo no fim). Também confere que visitante sem login não lê nenhuma tabela e que o cadastro aberto está desligado.

### Prévia local (antes de publicar)

```bash
node admin/server.mjs                 # http://localhost:5600/admin/ (e o portal em http://localhost:5600/)
```

Serve a pasta `site/` como o GitHub Pages. Não usa chave nenhuma: entra com usuário e senha, igual ao publicado.

### O que faz

- **Login da equipe** com usuário e senha; quem não faz parte da equipe é recusado.
- **Clientes:** cadastrar, editar, inativar e excluir (só quem não tem conteúdos; com conteúdos, inative). Cada cliente tem um identificador único (`slug`) e pode ter uma **foto/logo** (PNG, JPG ou WebP, reduzida para 512 px), que aparece no topo do portal dele.
- **Conteúdos:** cliente, título, data e horário, rede social, formato (imagem, carrossel, vídeo, stories ou outro), link da **referência** (imagem ou vídeo, com prévia na lista e nos detalhes), legenda, observação para o cliente, observações internas e status (planejado, em produção, aguardando aprovação, ajustes solicitados, aprovado, publicado).
- **Arte final:** nos detalhes do conteúdo, enviar arquivos (imagem, GIF ou vídeo MP4/WebM/MOV, até 50 MB cada) e/ou links de vídeo, na ordem do carrossel (setas para reordenar). Depois, **Enviar para aprovação**: o cliente vê a arte final no portal e aprova ou pede ajuste com uma mensagem. O histórico das respostas aparece no painel; aprovado, dá para **Marcar como publicado**. Se a arte mudar depois da aprovação, o painel avisa para enviar de novo.
- **Aprovação de anúncios** (menu "Anúncios"): criativos de anúncios pagos, separados do calendário. Cadastro com cliente, título, contexto e objetivo da campanha, plataforma (Meta, Google, TikTok ou outra), formato (imagem, vídeo, carrossel), criativo (arquivos de até 50 MB ou links), texto principal, headline, descrição, CTA, link de destino e observações. Salva como **rascunho** (só a equipe vê), envia para aprovação (o cliente vê na hora), e o histórico registra quem enviou, quando, quem aprovou ou pediu alterações e o comentário. Cada envio guarda uma **versão** (textos + criativo) que pode ser aberta depois. Enquanto o cliente avalia, o anúncio fica travado: para mudar, "Recolher para editar"; aprovado, "Reabrir"; e "Arquivar"/"Reativar". O menu mostra quantos anúncios têm alterações pedidas. Na lista, marque vários anúncios (ou "Selecionar todos") para **enviar para aprovação** ou **arquivar** de uma vez; os que não podem (sem criativo, já com o cliente) ficam de fora e o painel avisa antes. Criativo que é post do Instagram ou vídeo do Vimeo aparece como capa nos cards. No cadastro, escolha se o criativo é **Referência** (o cliente aprova a ideia antes da arte) ou **Arte final**; dá para mudar vários de uma vez pela seleção em massa. Depois da referência aprovada, "Reabrir", trocar pela arte final e enviar de novo (vira nova versão). A referência pode ir **sem arquivo nem link**: basta escrever o campo "Escopo, ideia e referências" (o cliente lê o texto e aprova a ideia). Arte final continua exigindo pelo menos um arquivo ou link.
- **Importar anúncios:** na mesma seção Importar, escolha "Anúncios" e use o modelo `modelo-importacao-anuncios.xlsx`. Colunas: Título do anúncio, Plataforma, Formato (obrigatórias), Objetivo, Contexto, Texto principal, Headline, Descrição, CTA, Link de destino, Link do criativo (um ou vários, na ordem do carrossel), Observações, Tipo do criativo (Referência/Arte final; vazio = Referência quando há link ou quando está marcado para enviar) e "Enviar para aprovação" (sim/não). Entram como rascunho; os marcados com "sim" e com link do criativo vão direto para o cliente. Arquivos do computador: envie depois, nos detalhes do anúncio.
- **Importar:** escolher o cliente e uma planilha (.xlsx ou .csv; há um modelo para baixar). O painel mostra a prévia linha a linha (pronto, com erro, parece repetido), com a miniatura da referência, e importa só as linhas marcadas, de uma vez. Colunas: Título, Data, Horário, Rede social, Formato, Link da referência, Legenda, Observação para o cliente, Observações internas e Status (vazio = planejado).
- Criar, ver detalhes, editar e excluir (com confirmação).
- **Status em massa:** marque conteúdos na lista (ou "Selecionar todos"), escolha o status e clique em **Aplicar**. O painel confirma antes e avisa quantos passam a aparecer (ou deixam de aparecer) no calendário do cliente.
- **Capa da referência em vídeo:** YouTube e Google Drive (arquivo público) mostram a capa oficial; arquivo de vídeo (.mp4, .webm) mostra o primeiro quadro. Vimeo, TikTok e Instagram não oferecem capa sem serviços de terceiros: na lista aparece o ícone de vídeo. Posts e reels públicos do Instagram aparecem nos detalhes (painel e portal) pela página oficial de incorporação do Instagram.
- Filtros por cliente, período e status, guardados no endereço da página.
- Estados de carregamento, sucesso, erro (com "Tentar novamente") e lista vazia.

### Como a proteção funciona

- **Quem protege os dados é o banco**, não a página. Todas as tabelas têm RLS: sem login, nada; com login, só quem está em `agency_members`. Mesmo que alguém copie a página ou chame a API do Supabase direto, não recebe dados.
- O navegador só conhece a **chave publicável** (`site/admin/js/config.js`), que sozinha não dá acesso a nada. A **chave secreta** fica só em `admin/.env`, no computador da agência.
- Usuários só são criados pelo `admin/equipe.mjs`. O cadastro aberto do Supabase precisa ficar **desligado** (Authentication → Sign In / Providers → "Allow new users to sign up"). O `verify.mjs` e o `equipe.mjs verificar` conferem.
- Cada usuário vira um endereço interno `equipe+<usuario>@digitalgalaxy.com.br` no Supabase Auth. Nenhum e-mail é enviado para ele.
- A página tem CSP (só arquivos do site e o Supabase do painel), `noindex` e não aparece dentro de outros sites (iframe).
- Sessão: token de acesso de 1 hora, renovado sozinho. "Sair" apaga a sessão do navegador e a encerra no Supabase.

### Central de aprovação de conteúdos (link público, sem login)

**Duas aprovações separadas**, cada uma com status e histórico próprios (aprovar a ideia não aprova o final):

| Etapa | O cliente vê | Status no conteúdo |
|---|---|---|
| **Ideia (planejamento)** | título, data, rede, formato, ideia, roteiro e "Observações do planejamento". Nunca legenda, hashtags, arte, vídeo ou arquivos | `approval_status` ("Ideia: …" na lista) |
| **Conteúdo final** | arte/vídeo/arquivos, legenda, hashtags, CTA, data e "Observações para o cliente" | `final_status` ("Final: …") |

O banco recorta o que cada etapa mostra (`private.approval_view`), inclusive para lotes antigos. O formulário do conteúdo é dividido em **1. Planejamento**, **2. Produção** (fica com a equipe até a aprovação final) e **3. Interno**. Nos detalhes do conteúdo, **Enviar para aprovação da ideia** ou **Enviar para aprovação final** coloca o conteúdo no lote daquele cliente, mês e etapa (ou cria um) e abre o envio. A aprovação final precisa de arte (ou vídeo/arquivo) ou legenda. O tipo do lote não muda depois de enviado. Mudar só a legenda não pede para reaprovar a ideia (o "mudou depois do envio" compara só os campos da etapa). O portal com login também só mostra legenda, texto da arte e arquivos depois do envio para a aprovação final.

Menu **Aprovações** no painel:

1. **Novo lote**: cliente, título, mês e a etapa — **Ideia (planejamento)** ou **Conteúdo final**.
2. **Adicionar conteúdo**: marque os conteúdos do mês do cliente (ou crie um novo dali mesmo). Ordene com as setas; retirar um conteúdo preserva o histórico.
3. **Gerar link para aprovação**: escolha os conteúdos, título, mensagem de abertura, expiração opcional e se o cliente pode aprovar um a um e/ou todos de uma vez. Cada conteúdo enviado vira uma **versão congelada**: o cliente aprova exatamente o que viu. O link é copiado na hora; **Copiar mensagem WhatsApp** já traz o texto pronto com o link.
4. O cliente abre `https://painel.digitalgalaxy.com.br/aprovacao/#<código>` (sem conta, sem senha), vê o tipo de aprovação (explicação ao tocar), o progresso, a lista de cartões compactos (data, status, título, formato; a miniatura da arte só aparece quando há arte) ou o calendário (no celular vira agenda), com filtros. O cartão abre o detalhe (painel amplo no computador, tela cheia no celular) com anterior/próximo ("Conteúdo 2 de 6", setas do teclado, deslizar o dedo no celular), a ideia, o roteiro, a legenda e informações extras em seções que abrem, e as ações **Aprovar conteúdo** (com confirmação) ou **Solicitar ajuste** (comentário obrigatório); depois de decidir, "Próximo pendente". No celular, o botão **Aprovar todos os pendentes** fica fixo no rodapé da tela (confirmação com a quantidade; quem tem ajuste pedido não entra). Na primeira ação pedimos um nome para o histórico (identifica a sessão, não comprova identidade).
5. As respostas aparecem no painel: contagens e status geral de cada lote, quem precisa aprovar, **Avisos** (a cada 30 s, sem recarregar), histórico de cada lote e de cada conteúdo, e **Relatório PDF**.
6. Ajuste pedido: edite o conteúdo e clique em **Reenviar nova versão**; o cliente vê "Revisado e reenviado" com o pedido anterior. Conteúdo alterado depois do envio fica marcado no painel até ser reenviado.
7. **Regenerar link** (o anterior para na hora), **Desativar link**, **Visualizar como cliente** (pré-visualização só para a equipe), **Arquivar lote** e **Excluir** (no cartão ou em "Gerenciar conteúdos"; com confirmação). Excluir um lote já enviado desativa o link na hora e apaga o histórico de decisões daquele lote; os conteúdos continuam no calendário e os que ainda aguardavam aprovação voltam para rascunho. Não dá para desfazer: para só tirar da lista, arquive.

Segurança: token de 32 bytes aleatórios (43 caracteres) depois do `#` (não vai ao servidor do site nem em Referer); no banco só o SHA-256 (o token fica cifrado no Vault para copiar de novo); tudo conferido na função `aprovacao` (Edge Function) e no banco, por lote; limite de tentativas por IP e por link; arquivos por links assinados de 30 minutos; páginas com `noindex` e `robots.txt`. Qualquer pessoa com o link válido pode ver e aprovar: envie só ao cliente e desative quando precisar. Avisos por e-mail/WhatsApp ainda não existem (`approval_events` está pronto para isso).

Status separados no conteúdo: **Aprovação** (rascunho, aguardando aprovação, aprovado, ajustes solicitados, revisado e reenviado) e **Produção** (em produção, pronto para agendar, agendado, publicado). O calendário continua usando a situação calculada dos dois.

### Gerador de artes do cliente

O cliente cria artes prontas (oferta de produto, plano/pacote de serviço e aviso de feriado ou horário) com a identidade visual da marca dele, em **stories** (1080×1920), **feed** (1080×1080) e **A4 para impressão** (2480×3508). Fica em `painel.digitalgalaxy.com.br/artes/` e aparece como a aba **Criar artes** no portal, só para clientes com a identidade liberada.

- **Na agência (painel → Clientes → botão ✦ "Identidade para artes"):** logos (símbolo, principal e alternativo, de preferência PNG sem fundo), cores (principal, apoio, preço, alerta e título), unidades (nome, marca, endereço, WhatsApp e qual logo usar), campanhas liberadas (Natal, Black Friday, Verão…) e a frase depois da validade. Desmarcar "Gerador de artes liberado" tira a aba do cliente.
- **No portal do cliente:** escolhe a unidade (o WhatsApp entra sozinho no card), o modelo, o formato e a campanha, preenche os campos obrigatórios e toca em **Gerar arte** e **Baixar imagem**. A foto pode vir do aparelho, colada da web ("Copiar imagem") ou por link; nas fotos de produto, o fundo liso (branco) sai automaticamente.
- **Modelos por nicho:** a agência escolhe quais aparecem para cada cliente: Oferta de produto (varejo), Plano/pacote/serviço, Evento/aula/episódio (academias, podcasts, eventos), Antes e depois (estética automotiva, limpeza, beleza), Frase/dica/depoimento e Aviso (feriado, horário).
- **Link do produto:** na Oferta, colar o link da página do produto e tocar em **Buscar dados** preenche nome, descrição, preço (e o "de", se a loja mostrar) e a foto, já sem fundo. A leitura é feita no servidor pela função `ler-produto` (Supabase Edge Function), só para quem está logado.
- **Lojas que bloqueiam leitura automática (Petz, Mercado Livre, Petlove...):** o bloqueio é respeitado. Use o botão **Enviar para o gerador**: arraste-o (na página Criar artes) para a barra de favoritos; na página do produto, na loja, clique nele e o gerador abre já preenchido. Ele lê só a página que a pessoa está vendo, no navegador dela.
- **Estilos e composições:** estilo do layout (Ondas, Diagonal, Geométrico ou Limpo) muda cabeçalho e rodapé de todos os modelos; a Oferta tem as composições "Produto ao lado do preço" e "Produto em destaque, preço no canto".
- **Recorte com IA:** a foto do produto passa por um modelo de recorte que roda no próprio navegador (nada sai do aparelho; ~16 MB baixados só na primeira vez, de `site/vendor/recorte/`). Ele separa o produto mesmo quando a embalagem é clara como o fundo. Se não carregar, usa o recorte simples abaixo.
- **Recorte simples (reserva):** tira fundo branco/liso, as sombras cinzentas da foto da loja e a franja clara da borda, sem apagar o que está dentro do produto (letras e rótulos brancos ficam); a opção **Sombra no recorte** põe uma sombra de chão e uma sombra suave no produto.
- Os dados ficam na tabela `brand_kits` (só a equipe lê e altera); o cliente lê a própria identidade por `portal_brand_kit()`.

### Estrutura

```
site/admin/                    ← publicado em /admin/
├── index.html                 Entrada (login) + painel (Conteúdos, Clientes e Importar, modais, detalhes)
├── modelo-importacao-conteudos.xlsx  Modelo da planilha de importação
├── css/admin.css              Estilos do painel (reaproveita o style.css do portal)
└── js/
    ├── main.js                Entrada, checagem da equipe, navegação e estado
    ├── config.js              Endereço do Supabase e chave PUBLICÁVEL
    ├── auth.js                Login, renovação e saída (Supabase Auth)
    ├── api.js                 Valida e chama o banco com a sessão
    ├── data/store.js          Leitura e escrita no Supabase (navegador e comandos locais)
    ├── domain/rules.js        Validações, regras de usuário e senha
    ├── lib/spreadsheet.js     Leitor de .xlsx e .csv (sem bibliotecas externas)
    ├── domain/import.js       Planilha → conteúdos (colunas, datas, apelidos, erros, repetidos)
    ├── views/                 clients.js, contents.js, content-review.js (arte final e aprovação),
    │                          import.js (Importar) e access.js (acesso do cliente ao portal)
    └── ui/                    dialogs.js e states.js
admin/                         ← só no computador da agência (não publicado)
├── equipe.mjs                 Criar usuários, trocar senha, listar, remover
├── verify.mjs                 Verificação no banco real
├── server.mjs                 Prévia local de site/
├── test/fixtures/             Imagem e vídeo usados só nos testes
├── .env.example               Modelo de configuração (o .env de verdade fica fora do git)
└── test/                      Testes automáticos (memory-store e fake-supabase são só para testes)
supabase/migrations/           Estrutura do banco (tabelas, regras, segurança)
supabase/functions/acesso-cliente/  Função que cria, troca a senha e remove logins de cliente (painel)
```

Para publicar uma mudança na função: `supabase functions deploy acesso-cliente --no-verify-jwt` (ou pelo painel do Supabase). O arquivo `accounts.js` da função é cópia de `site/js/domain/accounts.js`; o teste `portal.test.mjs` avisa se os dois ficarem diferentes.

### Banco de dados (Supabase, projeto `digitalgalaxy-portal`, São Paulo)

| Tabela | Conteúdo |
|---|---|
| `clients` | Nome, identificador (`slug`), segmento, contato, observações, ativo |
| `contents` | Conteúdos de cada cliente (campos acima) e `version`, que sobe quando muda algo que o cliente vê |
| `agency_members` | Quem da equipe pode entrar no painel: perfil (admin ou colaborador), nome, função, e-mail de contato, ativo e permissões (preenchida pela seção Equipe ou pelo `equipe.mjs`, que cria administradores) |
| `agency_member_clients` | Clientes liberados para cada colaborador |
| `content_assignees`, `content_events` | Responsáveis de cada conteúdo e o histórico de mudanças (quem fez e quando) |
| `tasks`, `task_assignees`, `task_labels`, `task_events` | Demandas do quadro (subtarefa por `parent_id`, cliente opcional = interna, ligação opcional a um conteúdo, etapa oficial + coluna, prioridade, entrega com hora, posição, arquivamento e `version`), responsáveis, etiquetas e histórico |
| `task_comments`, `task_comment_edits`, `task_checklist` | Comentários das demandas (resposta, menção, editado/apagado) com o texto anterior de cada edição, e o checklist |
| `push_subscriptions` | Aparelhos em que cada pessoa da equipe ativou os avisos (cada um vê só os próprios; grava só por `push_subscribe`/`push_unsubscribe`) |
| `board_columns`, `labels`, `projects` | Colunas do quadro (cada uma ligada a uma etapa oficial), etiquetas coloridas e projetos de cada cliente |
| `client_members` | Login de cada cliente no portal, ligado a **um** cliente (preenchida pelo `equipe.mjs criar-cliente`) |
| `ads`, `ad_assets` | Anúncios pagos e o criativo de cada um (bucket privado `ad-media` ou links). Status e versão só mudam pela função `ad_transition` (equipe) e `portal_ad_decide` (cliente); um gatilho recusa mudanças diretas e edição enquanto o cliente avalia |
| `ad_versions`, `ad_events` | Cópia de cada versão enviada e o histórico completo (envios, decisões com comentário, recolher, reabrir, arquivar). Nunca apagados por um novo envio. `ad_events.notified_at` fica pronto para um futuro aviso por e-mail |
| `content_assets` | Arte final de cada conteúdo, em ordem: arquivo no armazenamento ou link de vídeo |
| `content_approvals` | Respostas do cliente: versão, aprovado ou ajustes, mensagem e quem respondeu |
| `client_calendar_items` (visão) | Calendário do cliente para a equipe: sem observações internas e só com status aguardando aprovação, aprovado ou publicado |
| `portal_client()` e `portal_agenda(p_from, p_to)` | **As únicas portas do cliente** (a aprovação é combinada no grupo; `portal_calendar`/`portal_decide` e as de anúncios estão revogadas). `portal_agenda` traz a ideia, como vai ser, texto na arte, objetivo, legenda, observação e arte final, nunca a referência. Histórico: Descobrem o cliente pela sessão (não recebem id de cliente): devolvem só os conteúdos liberados dele (com arte final e a última resposta), sem observações internas, e registram a aprovação ou o pedido de ajuste só se o conteúdo for dele, estiver aguardando aprovação e a versão for a atual. O cliente não tem nenhum acesso direto às tabelas |

**Armazenamento (Supabase Storage):** `client-logos` (público, 2 MB, só fotos/logos) e `content-media` (privado, 50 MB por arquivo). A arte final é aberta por links temporários de 1 hora; o cliente só consegue gerar link para arquivos de conteúdos dele já liberados. Só a equipe envia ou apaga arquivos. No plano gratuito do Supabase o armazenamento total é de 1 GB.

Em cada conteúdo, **Observação para o cliente** (`client_notes`) aparece no portal; **Observações internas** (`internal_notes`) nunca saem do painel.

### Testes

```bash
P=$(npm root -g)/playwright/index.mjs
node admin/test/store.test.mjs                    # banco, login e equipe (sem rede)
node admin/test/portal.test.mjs                   # links de mídia, repositório do portal, contas de cliente, função acesso-cliente
PLAYWRIGHT=$P node admin/test/e2e.mjs             # painel da agência, ponta a ponta
PLAYWRIGHT=$P node admin/test/portal-e2e.mjs      # painel → calendário do cliente, ponta a ponta
PLAYWRIGHT=$P node admin/test/review-e2e.mjs      # foto, arte final, aprovação/ajuste e importação, ponta a ponta
PLAYWRIGHT=$P node admin/test/approvals-e2e.mjs    # central de aprovação: lote → link → cliente (computador e celular) → avisos → nova versão → aprovar todos → relatório → desativar
PLAYWRIGHT=$P node admin/test/inicio-e2e.mjs      # Início, menu ⋯, comentários com @menção e avisos (computador e celular)
PLAYWRIGHT=$P node admin/test/calendario-e2e.mjs   # calendário (mês, semana, dia, cores, arrastar) e o painel no celular
PLAYWRIGHT=$P node admin/test/demandas-e2e.mjs    # gestão de demandas: quadro, criar, arrastar, painel, edição simultânea, colunas, conteúdo → demanda, permissões, celular
PLAYWRIGHT=$P node admin/test/demandas2-e2e.mjs   # demandas etapa 2: subtarefas delegadas, checklist, comentários (menção, resposta, edição, apagar), etiquetas, avisos, permissões
node admin/test/push.test.mjs                     # avisos no celular: cifra do aviso, assinatura, gancho do banco, uma vez só, receptor (sw.js)
PLAYWRIGHT=$P node admin/test/push-e2e.mjs        # avisos no celular pela tela: ativar, receber, tocar e abrir, sair, outro usuário, iPhone, manifesto
PLAYWRIGHT=$P node admin/test/minhas-e2e.mjs      # duas pessoas: demanda passada no quadro chega sozinha em Minhas/Início do responsável; Nova, etapa, concluir
PLAYWRIGHT=$P node admin/test/edicao-e2e.mjs     # pedido de edição: pedido com pasta do Drive, editor entrega pelo celular, ajuste (rodada 2), aprovação, permissões
PLAYWRIGHT=$P node admin/test/navegacao-e2e.mjs  # rotas: endereço direto, título/menu, inexistente, voltar/avançar, filtros no endereço, permissões (inclusive no servidor)
node admin/test/finance.test.mjs                 # financeiro: centavos, validação, totais
PLAYWRIGHT=$P node admin/test/financeiro-e2e.mjs # financeiro: lançar, parcial, estorno, cancelar, clique duplo, sócio só consulta, sem acesso, celular
PLAYWRIGHT=$P node admin/test/metas-e2e.mjs      # metas: MEI, faturamento, teto por categoria, clientes, meta do ano, repetir mês, sócio, sem acesso
PLAYWRIGHT=$P node admin/test/mensalidades-e2e.mjs # mensalidades: cadastrar (as cobranças entram sozinhas), sem duplicar, recebeu, reajuste, pausar, sócio, sem acesso
PLAYWRIGHT=$P node admin/test/painel-e2e.mjs      # painel novo: menu lateral, CRM (cadastro com mensalidade, Kanban, ficha, histórico, arquivo), parcelado, recorrente, Dashboard, avisos com WhatsApp, calendário, tema, sócio, sem acesso, celular
PLAYWRIGHT=$P node admin/test/otimizacao-e2e.mjs  # exclusão definitiva com 2 confirmações (lançamentos, parcelamento, mensalidade, anúncio, demandas, cliente), cliente parcelado com datas livres, à vista, demandas rápidas com modelos e lista, anúncios por cliente
PLAYWRIGHT=$P node admin/test/aprovacao-rapida-e2e.mjs  # link de aprovação direto do conteúdo: link do Drive + legenda → link copiado; cliente vê o vídeo e a legenda e aprova; vários conteúdos num link
PGHOST=/tmp PGPORT=5499 admin/test/sql/rodar.sh   # (opcional, precisa de PostgreSQL 16 local) aplica TODAS as migrações e confere CRM, parcelas, recorrências e permissões
PLAYWRIGHT=$P SHOTS=pasta node admin/test/painel-shots.mjs   # só capturas do painel novo (claro, escuro e celular), com dados de teste
PLAYWRIGHT=$P node admin/test/busca-e2e.mjs       # busca rápida (Ctrl+K): demandas, conteúdos, clientes e seções; teclado; permissões; celular
PLAYWRIGHT=$P node admin/test/movimento-e2e.mjs   # interações: tempos do movimento, cliques repetidos, teclado, toque, "reduzir movimento", nada animando à toa
PLAYWRIGHT=$P node admin/test/equipe-e2e.mjs      # equipe: criar colaborador, demanda com prazo, o que ele vê e o que o servidor recusa, desativar
PLAYWRIGHT=$P node admin/test/ads-e2e.mjs         # aprovação de anúncios: rascunho → envio → alterações → nova versão → aprovação
PLAYWRIGHT=$P UX_SHOTS=pasta node admin/test/ux-shots.mjs   # só capturas do portal (computador e celular) para revisão visual
PLAYWRIGHT=$P UX_SHOTS=pasta node admin/test/ux-approval-shots.mjs   # só capturas da página pública de aprovação (lista, detalhe, calendário)
PLAYWRIGHT=$P UX_SHOTS=pasta node admin/test/ux-mobile-shots.mjs   # só capturas do painel INTEIRO no celular (Início, Minhas, quadro, demanda, calendário, aprovações…), com rolagem lateral e alvos pequenos
PLAYWRIGHT=$P UX_SHOTS=pasta node admin/test/ux-admin-shots.mjs   # só capturas do painel no celular, com a medida de rolagem lateral
```

Os testes de ponta a ponta usam um Supabase de mentira em memória (**só para teste**). O do portal abre o painel e o portal lado a lado e confere: imagem cadastrada na data certa e proporcional, vídeo do YouTube no player oficial, arquivo de vídeo, reel do Instagram no player oficial, link do Facebook e imagem quebrada com aviso, mudança de data (inclusive para outro mês), edição e exclusão refletidas, atualização automática, outro cliente sem acesso, tentativas de trocar parâmetros, semana, carregando, erro, celular, a demonstração removida e o acesso do cliente criado, trocado e removido pelo painel (rodando o código real da função). O de revisão confere foto do cliente, envio e ordem da arte final, tipo de arquivo recusado, carrossel no portal (inclusive no celular), pedido de ajuste com mensagem, nova versão, aprovação de versão antiga recusada, aprovação, marcar como publicado, outro cliente sem acesso e a importação (.xlsx e .csv). O `admin/verify.mjs` repete o essencial no banco real, inclusive as aprovações.

## Portal do cliente (`site/`)

O cliente entra em `https://painel.digitalgalaxy.com.br` com o usuário e a senha criados no painel (Clientes → Acesso ao portal) ou pelo `equipe.mjs criar-cliente` e vê o calendário com os conteúdos do cliente dele que estão **Aguardando aprovação**, **Aprovados** ou **Publicados**. Sem login, nenhum dado é pedido ao banco.

- **Só o calendário, sem aprovar pelo portal:** a aprovação é combinada no grupo do cliente. Cada conteúdo é explicado em campos guiados que a equipe preenche no painel: **A ideia**, **Como vai ser** (cenas, slides ou o que aparece), **Texto na arte**, **Objetivo** e **Legenda**. A **referência** (link de inspiração) fica só para a equipe: o banco não a entrega ao cliente. A aba de anúncios está desligada no portal (`PORTAL_FEATURES` em `site/js/config.js`).

- **Aprovação de anúncios** (desligada no portal desde nov/2026; aba ao lado do calendário, com o número de anúncios esperando resposta): abas por status (todos, aguardando, alterações, aprovados, arquivados), cards com a prévia, e os detalhes com o anúncio simulado como post patrocinado, todos os textos, o link de destino, as observações e o histórico. **Aprovar anúncio** pede confirmação; **Solicitar alterações** exige um comentário. Rascunhos e anúncios de outros clientes nunca chegam ao navegador (funções `portal_ad_list` e `portal_ad_decide`). Referências aparecem com a etiqueta "Referência" e um aviso de que a arte final vem depois.
- **Baixar PDF** (botão no topo do calendário): gera no próprio navegador um PDF do mês aberto, com a grade dos dias (horário e título de cada postagem, na cor do status) e a lista completa (data, horário, título, rede, formato, status). Nada é enviado a servidor; o código está em `site/js/lib/pdf.js` e `site/js/ui/calendar-pdf.js`.
- **Destaques:** carrossel no topo que passa sozinho com o que o cliente tem para aprovar, os ajustes em andamento, os aprovados e os já publicados; cada destaque abre os detalhes. Os números do mês ficam embaixo, pequenos.
- **Calendário:** mês ou semana, com navegação; cada dia fica na cor do status dos conteúdos (âmbar para aprovar, vermelho em ajuste, verde aprovado, roxo publicado); no celular, pontinhos no dia, agenda abaixo com miniaturas e botões de aprovar sempre à mão nos detalhes.
- **Detalhes** (clique no conteúdo ou na data): título, prévia da mídia, legenda, rede social, data, status e a observação para o cliente. Data com vários conteúdos mostra a lista; data livre mostra "Nada programado para este dia".
- **Atualização:** busca de novo a cada 30 segundos, ao voltar para a aba e no botão **Atualizar**. O que a agência muda no painel aparece sozinho, inclusive no painel de detalhes aberto.
- **Ainda não gravam no banco:** aprovar, pedir ajuste, observações do cliente e ideias. Os componentes dessas ações estão no código (`ui/drawer.js`, `ui/ideas.js`) e ficam escondidos até a próxima etapa.
- A demonstração com dados fictícios foi removida: o portal só mostra dados reais, depois do login.

### Links de mídia aceitos (prévia)

| Link | Como aparece |
|---|---|
| Imagem (link direto do arquivo: .jpg, .png, .webp...) | Imagem inteira e proporcional, sem cortar nem esticar |
| YouTube (vídeo, Shorts, youtu.be) | Player oficial em modo de privacidade (`youtube-nocookie.com`) |
| Vimeo (inclusive não listado com o código) | Player oficial (`player.vimeo.com`) |
| TikTok (link completo `tiktok.com/@perfil/video/...`) | Player oficial (`tiktok.com/player`) |
| Google Drive (link de arquivo) | Prévia oficial do Drive (o arquivo precisa estar compartilhado com "qualquer pessoa com o link") |
| Arquivo de vídeo (.mp4, .webm, .ogg, .m4v, .mov) | Player do navegador, sem tocar sozinho |
| Post ou reel público do Instagram (`instagram.com/p/…`, `/reel/…`, com ou sem o perfil antes) | Página oficial de incorporação do Instagram (`instagram.com/p/<código>/embed`) |
| Perfil ou stories do Instagram, Facebook, links curtos do TikTok, Canva, páginas comuns | **Não são incorporados**: aviso amigável e botão para abrir o original |

Se a imagem ou o arquivo de vídeo não carregar, a prévia vira o mesmo aviso com o link. Players incorporados (YouTube, Vimeo, TikTok, Drive) não avisam quando o vídeo é privado ou foi removido: nesses casos aparece a mensagem da própria plataforma, e o link para abrir o original fica sempre embaixo.

### Como rodar

Site estático, sem build. Para ver localmente: `node admin/server.mjs` e abra http://localhost:5600/ (portal).

### Estrutura

```
site/
├── index.html                  Página do cliente (cabeçalho, resumo, calendário, ideias, painel e modal)
├── css/
│   ├── style.css               Tokens da marca, componentes e calendário
│   └── responsive.css          Tablet e celular (calendário com pontinhos + agenda do dia, painel vira folha de baixo)
├── js/
│   ├── main.js                 Liga os dados à tela: entrada do cliente, mês/semana, atualização
│   ├── config.js               Endereço do Supabase e chave PUBLICÁVEL
│   ├── domain/
│   │   ├── model.js            Entidades (Client, Plan, Activity, Approval, Comment, Idea), tipos e status
│   │   ├── status.js           Regras: status (da agência ou calculado pelas aprovações); indicadores do mês
│   │   ├── content-mapping.js  Linha do banco → Activity do calendário
│   │   └── accounts.js         Usuário e senha (equipe e clientes)
│   ├── data/
│   │   └── supabase-repository.js  Dados do portal (funções portal_profile / portal_contents)
│   ├── lib/                    Datas em pt-BR, utilitários de DOM, ícones, login (auth.js)
│   └── ui/                     Componentes: calendar, drawer, highlights (destaques), ideas, preview, media, badges, toast
├── fonts/                      Sora e Orbitron (locais, as mesmas do site)
└── images/logo/                Favicons da marca
```

### Modelo de dados da tela

| Entidade | O que é | Pertence a |
|---|---|---|
| `Client` | Empresa atendida | — |
| `Plan` | Planejamento de um mês (`AAAA-MM`), com o "Nosso foco neste mês" e a visibilidade (`rascunho` / `compartilhado`) | Client |
| `Activity` | Conteúdo ou atividade do calendário (post, carrossel, reels, stories, campanha, ação, gravação, reunião), com data, horário, plataformas, objetivo, ideia, legenda, mídias e **versão** | Plan |
| `Approval` | Decisão do cliente (`aprovado` / `ajustes` + mensagem) sobre **uma versão** do conteúdo | Activity |
| `Comment` | Observação vinculada a uma atividade (do cliente ou da agência) | Activity |
| `Idea` | Sugestão enviada pelo cliente, com data sugerida opcional e status | Client |

Hoje `Client`, `Activity` (com a arte final) e `Approval` vêm do banco. `Plan`, `Comment` e `Idea` são o desenho de uma próxima etapa. Uma aprovação vale só para a versão aprovada: qualquer mudança que o cliente vê (inclusive na arte final) sobe a `version`.

## Próximas etapas (preparadas, não implementadas)

1. **Comentários e ideias do cliente no banco** e "foco do mês".
2. **Exportar cronograma em PDF.** Gerar no admin a partir de `Plan` + `Activity[]` do mês, com a identidade da Digital Galaxy (impressão de uma página própria do cronograma ou geração no servidor).
3. **Compartilhar via WhatsApp.** Link `https://wa.me/?text=...` com a mensagem e o link do planejamento. Anexar o PDF automaticamente exige a API oficial do WhatsApp Business; sem ela, o PDF é enviado manualmente.

## Publicação

Antes de publicar uma mudança de CSS ou JS, rode `node admin/versao.mjs` (coloca a mesma versão em todos os arquivos, para o navegador nunca misturar arquivo novo com antigo do cache). O workflow `.github/workflows/pages.yml` publica a pasta `site/` (portal e `site/admin/`) no GitHub Pages a cada push na `main`, em `https://painel.digitalgalaxy.com.br`. As páginas têm `noindex`. A pasta `admin/` (ferramentas locais) não é publicada. Antes de publicar mudanças no painel, deixe o cadastro aberto do Supabase desligado (`node admin/equipe.mjs verificar`).
