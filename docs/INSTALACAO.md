# Guia de instalação do FisioVoz

Tempo total: cerca de **15 minutos para a coordenação** (uma vez só) e **2 minutos por celular** da equipe.
Tudo é gratuito: GitHub Pages (o app), Google Planilhas + Apps Script (banco de dados e e-mails).

| Etapa | Quem faz | Quantas vezes |
|---|---|---|
| 1. Conferir o GitHub Pages | Coordenação | Uma vez |
| 2. Criar o backend no Google (Apps Script) | Coordenação | Uma vez |
| 3. Configurar o acesso de moderador, cadastrar estudos e convidar a equipe | Moderador | Uma vez |
| 4. Instalar no celular de cada fisioterapeuta (com o convite pessoal) | Cada fisioterapeuta | Uma vez por celular |
| 5. Teste final | Coordenação | Uma vez |

---

## 1. GitHub Pages (o endereço do app)

O código já está no repositório e a publicação é automática: a cada atualização do branch `main`, o GitHub testa e publica o app.

1. Abra **https://talesfisioterapeuta-byte.github.io/App_voz_avaliacao/**
2. Se aparecer o FisioVoz, pule para a etapa 2.
3. Se aparecer *404*:
   - Abra **https://github.com/talesfisioterapeuta-byte/App_voz_avaliacao/settings/pages**
   - Em **Build and deployment → Source**, escolha **Deploy from a branch**.
   - Em **Branch**, escolha **`gh-pages`** e a pasta **`/ (root)`** e clique em **Save**.
   - Aguarde 1 a 2 minutos e abra o endereço de novo.
4. O GitHub Pages gratuito exige **repositório público**. Se o repositório for privado: *Settings → General → Danger Zone → Change visibility → Public*. Só o **código** fica público. **Nenhum dado de paciente vai para o GitHub.**

As publicações podem ser acompanhadas em **https://github.com/talesfisioterapeuta-byte/App_voz_avaliacao/actions**.

---

## 2. Backend no Google (planilha central + e-mails aos pesquisadores)

Use, de preferência, a **conta Google institucional do serviço**: é ela que envia os e-mails e guarda a planilha.

> **Tem mais de uma conta Google no navegador?** Faça esta etapa numa **janela anônima** (`Ctrl + Shift + N`) entrando só com a conta escolhida. Senão o Google tenta abrir o Apps Script com a conta errada e mostra *“Não foi possível abrir o arquivo”*.

1. Em **https://sheets.new**, crie uma planilha e dê o nome **FisioVoz – Banco de dados**.
2. Menu **Extensões → Apps Script**.
3. Apague o que estiver no editor e cole todo o conteúdo do arquivo
   **https://github.com/talesfisioterapeuta-byte/App_voz_avaliacao/blob/main/apps-script/Code.gs**
   (botão *Copy raw file*, no canto do arquivo). Clique no disquete para **Salvar**.
4. No topo do editor, escolha a função **`configurar`** e clique em **Executar**.
   - O Google pede autorização: **Revisar permissões → escolha a conta → Avançado → Acessar (não seguro) → Permitir**.
     O aviso aparece porque o script é seu e não foi publicado na loja do Google. As permissões pedidas são: planilha, envio de e-mail e agendamento.
   - Ao terminar, você recebe um e-mail **“FisioVoz – backend configurado (TOKEN)”** com o **TOKEN**. Guarde esse e-mail.
5. **Implantar → Nova implantação** e, na engrenagem, escolha **App da Web**:
   - Descrição: `FisioVoz`
   - **Executar como: Eu**
   - **Quem pode acessar: Qualquer pessoa** (o TOKEN é que protege o acesso)
   - **Implantar** e copie a **URL do app da Web**, que termina em **`/exec`**.

> **Alternativa sem partir da planilha:** em **https://script.google.com → Novo projeto**, cole o `Code.gs`, salve e execute `configurar`. O script cria sozinho a planilha **“FisioVoz – Banco de dados”** no seu Drive e manda o link por e-mail junto com o TOKEN. Depois, siga o passo 5 normalmente.

> **Atualizou o `Code.gs` depois?** No editor, apague tudo, cole o novo código e salve. Depois use **Implantar → Gerenciar implantações → lápis (Editar) → Versão: Nova versão → Implantar**. A URL e o TOKEN continuam os mesmos. Se o Google pedir autorização de novo, autorize como na primeira vez.
> Opcional: em **Configurações do projeto → Propriedades do script**, crie `HORA_RESUMO` com a hora do resumo diário (padrão: `7`).

---

## 3. Moderador: acesso, estudos e convites

### Papéis
| Papel | Pode |
|---|---|
| **Moderador** | Tudo: avaliar, cadastrar/alterar estudos, editar os roteiros das patologias, convidar e desativar fisioterapeutas |
| **Fisioterapeuta** | Avaliar pacientes, ver estudos e roteiros, ver o próprio histórico. Não altera estudos, roteiros nem equipe |

O **TOKEN do e-mail “backend configurado” é do moderador principal**. Os fisioterapeutas **nunca** recebem esse TOKEN: cada um recebe um **link pessoal**, que pode ser desativado individualmente.

### 3.1 Primeiro acesso (no computador)
1. Abra **https://talesfisioterapeuta-byte.github.io/App_voz_avaliacao/** e clique na **engrenagem**.
2. Preencha seu nome, CREFITO, setor e o **nome do serviço** (aparece nos convites e nos e-mails).
3. Em **Planilha central e e-mails**, cole a **URL `/exec`** e o **TOKEN** e clique em **Testar conexão**. Deve aparecer *“Seu acesso: Moderador”*.
4. Clique em **Salvar configurações**.

### 3.2 Cadastre os estudos
Na aba **Pesquisa → + Cadastrar novo estudo**, preencha título, coordenador, **e-mails dos pesquisadores** (separados por vírgula), patologias-alvo, idade, critérios de exclusão e a frequência do **resumo “chegou ou não”**. Os estudos ficam na planilha e **todos os celulares recebem a mesma lista**.

### 3.3 Instale no seu celular
1. Na engrenagem, clique em **Gerenciar equipe e convites** e depois em **Mostrar QR code do meu acesso**.
2. Aponte a **câmera do seu celular** para o QR code na tela do computador e toque no link que aparecer.
3. No celular, toque em **Aplicar configuração** e depois instale o app (veja a etapa 4).
   > Esse QR dá acesso de **moderador**: use só no seu celular.
   > **No iPhone:** primeiro instale o app pelo Safari e abra pelo ícone. Depois, em **Copiar link** na tela do computador, mande o link para você mesmo e cole-o dentro do app, na engrenagem, em **“Recebeu um link da equipe? Cole aqui”**.

### 3.4 Convide os fisioterapeutas (cerca de 50)
1. Em **Gerenciar equipe e convites → + Adicionar fisioterapeutas**, use o campo **“Vários de uma vez”**: cole uma pessoa por linha, no formato
   ```
   Nome; CREFITO; WhatsApp
   ```
   Dá para copiar as três colunas direto de uma planilha do Excel ou do Google Planilhas. Depois, clique em **Adicionar todos**.
2. Para cada pessoa, toque em **Enviar convite no WhatsApp**. O WhatsApp abre com a mensagem e o **link pessoal** prontos; é só enviar.
   - Também é possível usar **Compartilhar convite** (e-mail, Telegram…) ou **QR code**, para uma pessoa ao seu lado.
3. Acompanhe na lista quem **ainda não acessou**.
4. **Alguém saiu do serviço ou perdeu o celular?** Toque em **Desativar**: o celular dessa pessoa para de enviar dados à planilha, e os outros continuam funcionando. Para devolver o acesso, toque em **Reativar (novo link)** e envie o novo convite (o link antigo deixa de valer).
5. Para ter outro moderador, cadastre a pessoa com **Papel: Moderador**.

### 3.5 Roteiros das patologias
Na aba **Patologias**, só moderadores veem **Editar roteiro** e **Nova patologia**. As alterações vão para a planilha (aba *Patologias*) e chegam a **todos os celulares** na próxima vez que o app for aberto com internet.

---

## 4. Celular de cada fisioterapeuta

Cada fisioterapeuta recebe do moderador um **convite pessoal** (WhatsApp ou QR code). O nome e o CREFITO já vêm preenchidos.

### Android (Chrome)
1. Toque no **link do convite**. Ele abre no Chrome.
2. Toque em **Aplicar configuração**. Aparece *“Acesso: Fisioterapeuta”*, com seu nome e CREFITO.
3. Na tela inicial do app, toque em **Instalar no celular** (ou use o menu **⋮ → Instalar app**). O ícone FisioVoz aparece junto dos outros apps.
4. Abra pelo ícone e, na engrenagem, toque em **Baixar modelo agora** com **Wi-Fi** (cerca de 80 MB, uma única vez).

### iPhone (Safari)
No iPhone, o app instalado **não compartilha dados com o Safari**. Por isso a ordem é outra:
1. Abra **https://talesfisioterapeuta-byte.github.io/App_voz_avaliacao/** no **Safari**.
2. Toque em **Compartilhar** (quadrado com seta ↑) e depois em **Adicionar à Tela de Início**.
3. Abra o app **pelo ícone FisioVoz** na tela de início.
4. No WhatsApp, toque e segure o **link do convite** e escolha **Copiar**.
5. No app, abra a **engrenagem**, cole o link em **“Recebeu um link da equipe? Cole aqui”**, toque em **Usar** e depois em **Aplicar configuração**.
6. No Wi-Fi, toque em **Baixar modelo agora**.

### Permissão do microfone
Na primeira gravação, o celular pergunta se o app pode usar o microfone. Toque em **Permitir**.

---

## 5. Teste final (5 minutos)

- [ ] Na tela inicial, toque em **Testar com exemplo**. A avaliação fictícia aparece preenchida.
- [ ] Faça uma avaliação curta de teste com um colega fazendo o papel de paciente: calibração (ruído → você → colega), gravação, revisão e salvar, marcando que o paciente aceita contato para pesquisa.
- [ ] A planilha ganha linhas nas abas **Avaliacoes** e **AnamneseEspecifica**.
- [ ] Se a patologia combinar com algum estudo, o pesquisador recebe o e-mail. Toque em **Vou abordar** e depois em **Confirmar**. A resposta aparece na aba **Notificacoes** e no app (**Pesquisa → Atualizar respostas**).
- [ ] Para ver o resumo na hora: no editor do Apps Script, escolha a função **`enviarResumos`** e clique em **Executar**. Cada estudo recebe *“N paciente(s) compatível(is)”* ou *“Nenhum paciente compatível”*.
- [ ] Apague os registros de teste da planilha, se quiser.

---

## Problemas comuns

| Sintoma | Solução |
|---|---|
| Ao abrir o Apps Script aparece *“Não foi possível abrir o arquivo”* (Google Drive) | Há mais de uma conta Google aberta no navegador. Use uma **janela anônima** só com a conta dona da planilha, ou crie o script direto em **script.google.com** (alternativa da etapa 2). Em conta institucional, a TI pode ter bloqueado o Apps Script: teste com um Gmail. |
| *“Acesso desativado pelo moderador”* | O moderador desativou esse acesso. Peça um novo convite. |
| *“Apenas o moderador pode fazer isso”* | O celular está com acesso de fisioterapeuta. Estudos, roteiros e equipe são alterados pelo moderador. |
| E-mails param de sair no meio do dia (*“Cota diária de e-mails”* na aba Dados) | O Google limita os e-mails por dia: cerca de **100 destinatários** numa conta Gmail comum e **1.500** numa conta Google Workspace (institucional). Os avisos não se perdem: saem no dia seguinte. Com 50 fisioterapeutas, use uma **conta Google Workspace** para o backend ou reduza o número de pesquisadores por estudo. |
| *“Token inválido”* | O TOKEN no app deve ser idêntico ao do e-mail “backend configurado”. Peça um novo link da equipe. |
| *“Sem internet no momento”* ou o topo mostra *“N na fila”* | Normal sem conexão: os envios saem sozinhos quando a internet volta. Para forçar: **Dados → Enviar agora**. |
| O e-mail do pesquisador não chega | Veja o spam. Confira se o paciente aceitou contato para pesquisa e se o estudo tem e-mail válido. Cota do Gmail: cerca de 100 e-mails por dia (conta comum) ou 1.500 (Google Workspace). |
| O botão do e-mail abre *“Você precisa de permissão”* | A implantação precisa estar com **Quem pode acessar: Qualquer pessoa**. Depois de qualquer mudança no código, publique uma **Nova versão** (etapa 2). |
| Os estudos não aparecem no celular do fisioterapeuta | Abra a aba **Pesquisa** com internet: a lista é baixada da planilha. Confira se o celular foi configurado com o link da equipe. |
| No iPhone, a configuração “sumiu” | Ela foi feita no Safari e não no app instalado. Refaça o passo 5 do iPhone **dentro do app**. |
| A página mostra *404* | Veja a etapa 1 (Source = `gh-pages`, repositório público). |
| O app não atualizou depois de uma mudança no GitHub | Feche e abra o app de novo (às vezes duas vezes): a nova versão é baixada sozinha. |
