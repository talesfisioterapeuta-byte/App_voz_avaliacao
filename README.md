# FisioVoz – Prontuário fisioterapêutico por voz

Aplicativo (PWA) para o celular que grava a avaliação fisioterapêutica, **remove o ruído da sala e separa a voz do fisioterapeuta e do paciente das demais vozes do ambiente**, transcreve tudo **no próprio aparelho**, preenche automaticamente a ficha de avaliação com **NLP com guardrails**, guarda num **banco de dados em saúde** (planilha) e **avisa os coordenadores de pesquisa** quando chega um paciente que pode entrar no estudo deles.

Funciona também como **repositório de patologias**: cada patologia tem um roteiro de anamnese específico, que se soma à anamnese comum feita com todos os pacientes, e reúne o perfil clínico dos pacientes avaliados.

**Custo zero:** sem APIs pagas, sem créditos, sem servidor próprio. Hospedagem no GitHub Pages, transcrição com Whisper (código aberto) rodando no navegador, backend opcional em Google Apps Script.

> Projeto para o Serviço de Fisioterapia. Antes do uso com pacientes reais, ver a seção [Ética, LGPD e implantação](#ética-lgpd-e-implantação).

---

## Fluxo de uso

```
1. Consentimento ─► 2. Alinhamento de vozes ─► 3. Gravação ─► 4. Processamento ─► 5. Revisão ─► 6. Pesquisa integrada
   (LGPD/TCLE)        ruído + fisio + paciente    celular       Whisper local +       formulário     pré-triagem + aviso
                      (+ acompanhante)            na mesa       separação de vozes    + transcrição  aos coordenadores
                                                                + NLP com guardrails  + confirmação
```

1. **Consentimento** – registra o consentimento para gravação e, separadamente, o aceite de contato por pesquisadores.
2. **Alinhamento de vozes em ordem fixa** (antes da sessão; cada etapa só libera depois da anterior):
   **1º ruído da sala** (5 s sem ninguém falar, com o barulho normal) → **2º fisioterapeuta** (10 s; pode ser salvo) → **3º paciente** (10 s) → 4º acompanhante (opcional). O app mostra quanto cada voz se destaca do ruído (dB) e a qualidade da separação.
3. **Gravação** – botão grande, cronômetro, medidor de nível, pausa e tela sempre ligada, com o **roteiro de anamnese** (comum + específico da patologia) na tela como checklist. Também aceita um arquivo de áudio.
4. **Processamento para sala barulhenta**, veja abaixo.
5. **Revisão** – formulário preenchido com selo de confiança e o **trecho de origem** de cada campo, a patologia do repositório (sugerida pelo diagnóstico) e a anamnese específica. Na aba de transcrição dá para corrigir falante/texto e reaplicar a extração. Salvar exige confirmação.
6. **Pesquisa integrada** – compara o paciente com os estudos cadastrados (patologia/CID, idade, sexo, critérios de exclusão) e envia ao coordenador: **nome do paciente, patologia, fisioterapeuta avaliador, setor/leito e se entra ou não no estudo** (por e-mail automático, WhatsApp ou e-mail manual).

Use **“Testar com exemplo”** na tela inicial para ver o fluxo completo sem microfone.

## Sala barulhenta: só a voz do fisioterapeuta e do paciente

```
gravação ─► [1] remove o ruído da sala ─► [2] identifica quem fala ─► [3] filtro de vozes ─► Whisper ─► NLP
            subtração espectral com o      a cada 0,5 s (MFCC+pitch),   monta um áudio só com
            perfil do 1º teste + faixa      2º passe ajusta os perfis    fisio + paciente; demais
            de voz 80–7000 Hz               à acústica real da sala      vozes nunca são transcritas
```

1. **Remoção do ruído:** o barulho constante gravado no 1º teste (ar-condicionado, monitores, burburinho de fundo) é subtraído, faixa a faixa de frequência, da gravação e das amostras de voz. Frequências fora da voz humana são cortadas. Num teste simulado, a voz passou de 3 dB para 18 dB acima do ruído, e sem a remoção a calibração nem detectava as vozes.
2. **Quem fala:** cada janela de 1 s é comparada às vozes calibradas. Um 2º passe recalcula as vozes com os trechos da própria sessão em que o app teve certeza, adaptando-se à sala.
3. **Filtro de vozes:** só os trechos do fisioterapeuta/paciente (com 0,3 s de margem) vão para a transcrição. Vozes estranhas à sessão, como outro paciente, a equipe ou a TV, **não chegam ao transcritor**. Isso também deixa o processamento mais rápido. Se algo importante ficar de fora, há o botão *Reprocessar sem filtro de vozes*.

Dicas: celular a 30–50 cm entre os dois, sempre na mesma posição da calibração; se a sala mudar muito (ex.: ligaram um aparelho), regrave o 1º teste. As duas proteções podem ser desligadas em Configurações.

## Repositório de patologias e anamnese

- **Anamnese comum** (todo paciente): queixa principal, HDA, comorbidades referidas/negadas, medicamentos, cirurgias prévias, alergias, hábitos, atividade física, ocupação, moradia (com quem mora, escadas), funcionalidade prévia, dor, quedas e sinais vitais.
- **Anamnese específica**: 19 patologias já cadastradas (AVC, Parkinson, lesão medular, TCE, DPOC, pneumonia, COVID, asma, IC, pós-operatório cardíaco, IAM, fratura de fêmur, artroplastia, lombalgia, gonartrose, LCA, manguito rotador, fibromialgia e neoplasia), cada uma com o seu roteiro. Ex.: AVC → lado acometido, isquêmico/hemorrágico, data do ictus, fala, deglutição, espasticidade, AVC prévio.
- A equipe **cria patologias e edita os roteiros** no app: para cada pergunta, informa as palavras-chave e, se quiser, opções padronizadas (ex.: `direito, esquerdo, bilateral` ou `sim, não`). O app procura a pergunta do fisioterapeuta e usa a resposta do paciente. Se não houver pergunta, usa a frase em que as palavras aparecem.
- **Página de cada patologia**: roteiro com a taxa de resposta, perfil agregado dos pacientes (idade, sexo, comorbidades, sintomas, medicamentos, EVA, marcha), lista de pacientes, estudos de pesquisa vinculados e planilha própria (.xlsx).
- A tela *Patologias* também mostra o **perfil da anamnese comum de todo o serviço**.

## O que é extraído automaticamente

Identificação (nome, prontuário, data de nascimento, idade, leito), diagnóstico principal + **CID-10**, diagnósticos secundários, comorbidades referidas **e negadas**, medicamentos, queixa principal, tempo de evolução, relato do paciente, sintomas referidos/negados, dor (EVA e local), quedas, PA, FC, FR, SpO₂, temperatura, peso, altura, IMC, suporte de O₂/ventilatório, marcha/dispositivo auxiliar, força muscular (graus), ADM, MRC, Barthel, Berg, MIF, TC6, TUG, Borg, mMRC, Glasgow, conduta e objetivos.

Lista completa: [`docs/DICIONARIO_DE_DADOS.md`](docs/DICIONARIO_DE_DADOS.md). Regras de segurança: [`docs/GUARDRAILS.md`](docs/GUARDRAILS.md).

**Dica para a equipe:** dite em voz alta o que for medido – “pressão arterial doze por oito”, “saturação noventa e cinco”, “Berg trinta e oito”, “força grau três no membro superior direito”.

## Banco de dados e Big Data

| Saída | Conteúdo | Uso |
|---|---|---|
| **Planilha completa (.xlsx)** | Abas *Avaliações*, *Anamnese específica* (formato longo: uma linha por pergunta), *Transcrições*, *Notificações*, *Dicionário* | Equipe assistencial |
| **Planilha por patologia (.xlsx)** | Pacientes da patologia, com uma coluna por pergunta do roteiro | Repositório / pesquisa |
| **CSV identificado** | Uma linha por avaliação (abre no Excel em pt-BR) | Equipe assistencial |
| **Base pseudonimizada (.csv)** | Sem nome, prontuário, nascimento, leito, avaliador e textos livres; paciente identificado por código SHA-256 com chave secreta do serviço; idade em faixa etária; patologia, área e as respostas padronizadas do roteiro específico | Pesquisa / Big Data |
| **Google Planilhas (opcional)** | Planilha central única com as avaliações de toda a equipe | Consolidação |
| **Backup .json** | Tudo, para trocar de aparelho | Segurança |

Cada linha guarda também: campos preenchidos automaticamente, campos corrigidos, alertas de guardrail, qualidade da separação de vozes e versões do app/NLP – útil para auditar e publicar a acurácia do sistema.

## Publicação automática no GitHub (sem créditos)

O app já está publicado de forma automática:

**https://talesfisioterapeuta-byte.github.io/App_voz_avaliacao/**

- A cada envio de código para o branch `main`, o GitHub Actions roda os testes e, se passarem, publica a nova versão no branch `gh-pages`, que é servido gratuitamente pelo GitHub Pages. Nada precisa ser feito à mão.
- Se o endereço não abrir na primeira vez: *Settings → Pages → Build and deployment → Source: Deploy from a branch → Branch: `gh-pages` / `(root)` → Save*. Isso só é necessário uma vez.
- Acompanhe as publicações na aba **Actions** do repositório.

**No celular:** abra o endereço no **Chrome (Android)** ou **Safari (iOS)** → menu → **Adicionar à tela inicial**. Depois, em **Configurações** (engrenagem), informe nome, CREFITO e setor e toque em **Baixar modelo agora** (no Wi-Fi, ~80 MB, uma única vez).

> Microfone exige HTTPS, que o GitHub Pages já fornece. Para testar no computador: `npm start` e abra `http://localhost:8080`.
> Com repositório público, o **código** fica público, mas **nenhum dado de paciente** vai para o GitHub: os dados ficam no aparelho e na planilha do serviço.

## Planilha central + e-mail aos coordenadores (Google Apps Script, gratuito)

1. Crie uma planilha no Google Drive (preferencialmente conta institucional).
2. *Extensões → Apps Script*, apague o conteúdo e cole [`apps-script/Code.gs`](apps-script/Code.gs).
3. *Configurações do projeto (engrenagem) → Propriedades do script →* adicione `TOKEN` com uma senha longa.
4. *Implantar → Nova implantação → Tipo: App da Web*; Executar como **Eu**; Acesso **Qualquer pessoa**. Autorize.
5. Copie a URL que termina em `/exec`. No app: **Configurações → URL do App da Web** + **Token** → *Testar conexão*.

A partir daí, cada avaliação pode ir para a planilha central (abas `Avaliacoes`, `Transcricoes`) e os avisos de pesquisa saem por e-mail (aba `Notificacoes`). Cota gratuita do Gmail: ~100 e-mails/dia (contas comuns) ou ~1.500 (Workspace).

## Cadastro dos estudos (diretórios de pesquisa)

Aba **Pesquisa** → para cada estudo: título, diretório/linha de pesquisa, coordenador, e-mail, WhatsApp, patologias-alvo (ex.: `AVC`), prefixos CID-10 (ex.: `I6`), faixa etária, sexo e critérios de exclusão (ex.: `marcapasso, demência`).

Resultado da pré-triagem enviado ao coordenador:
- **Potencialmente elegível** – patologia e critérios compatíveis;
- **Verificar critérios** – falta informação (ex.: idade) ou critério de exclusão citado sem confirmação;
- **Não elegível** – tem a patologia, mas está fora da faixa etária/sexo ou tem critério de exclusão (pode ser desativado em Configurações);
- Estudos sem relação com a patologia não são notificados.

## Arquitetura

```
index.html / css / sw.js (PWA offline)
js/app.js          interface e fluxo
js/audio.js        microfone (cancelamento de eco e supressão de ruído) → PCM 16 kHz
js/denoise.js      remoção do ruído da sala (perfil do 1º teste) e filtro de vozes antes da transcrição
js/speaker.js      alinhamento de vozes: MFCC + pitch, perfis, 2º passe adaptativo, rótulo fisio/paciente/ambiente
js/patologias.js   repositório de patologias, roteiros de anamnese específica, perfil agregado
js/asr-worker.js   Whisper (Transformers.js) em Web Worker – WebGPU ou CPU
js/nlp.js          NLP clínico pt-BR por regras + guardrails (negação, perguntas, faixas, evidências)
js/research.js     pré-triagem de elegibilidade e mensagens aos coordenadores
js/export.js       .xlsx/.csv, base pseudonimizada, dicionário
js/db.js           IndexedDB (offline) + auditoria + backup
js/sync.js         envio ao Google Apps Script
apps-script/Code.gs  backend gratuito (planilha + e-mail)
tests/             testes (node --test) – NLP, guardrails, pesquisa, patologias, separação de vozes e sala barulhenta simulada
```

Testes: `npm test` (Node 20+). Dicionário: `node scripts/gerar-dicionario.mjs`.

## Ética, LGPD e implantação

- **Dado sensível de saúde (LGPD art. 5º, II e art. 11):** uso para tutela da saúde pelo serviço; para pesquisa, submeter o projeto ao **CEP** (Plataforma Brasil) e usar a base pseudonimizada (art. 13).
- **Consentimento:** gravação só com consentimento registrado; contato por pesquisadores só com aceite específico.
- **Minimização:** áudio não é enviado a lugar nenhum e não é guardado por padrão; notificações podem usar só iniciais.
- **Segurança do aparelho:** use celulares institucionais com bloqueio de tela; os dados locais ficam no navegador daquele aparelho. Faça backup/sincronização regularmente.
- **Institucional:** alinhar com TI, Encarregado de Dados (DPO) e Comissão de Prontuário antes de usar como registro oficial. O FisioVoz gera a avaliação estruturada; a integração com o prontuário eletrônico do hospital (ex.: HL7 FHIR) é um passo futuro.
- **Responsabilidade clínica:** o conteúdo é sempre revisado e confirmado pelo fisioterapeuta; o sistema não faz diagnóstico.

## Próximos passos sugeridos

- Ampliar dicionários com termos reais do serviço e medir a taxa de correção por campo.
- Exportação FHIR (`Observation`, `Condition`) e modelo OMOP para Big Data multicêntrico.
- Diarização mais robusta (ex.: modelos de embeddings de locutor em ONNX) mantendo processamento local.
- Painel de recrutamento por estudo.

Licença MIT.
