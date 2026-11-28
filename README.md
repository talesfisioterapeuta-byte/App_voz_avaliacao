# FisioVoz – Prontuário fisioterapêutico por voz

Aplicativo (PWA) para o celular que grava a avaliação fisioterapêutica, **separa a voz do fisioterapeuta e do paciente das vozes do ambiente**, transcreve tudo **no próprio aparelho**, preenche automaticamente a ficha de avaliação com **NLP com guardrails**, guarda num **banco de dados em saúde** (planilha) e **avisa os coordenadores de pesquisa** quando chega um paciente que pode entrar no estudo deles.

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
2. **Alinhamento de vozes** (antes da sessão) – 4 s de silêncio (ruído do ambiente), 10 s da voz do fisioterapeuta (pode ser salva para as próximas avaliações) e 10 s do paciente. O app mostra a qualidade da separação.
3. **Gravação** – botão grande, cronômetro, medidor de nível, pausa; tela permanece ligada. Também aceita um arquivo de áudio.
4. **Processamento** – separa as vozes, transcreve com Whisper e extrai os dados. Falas de terceiros (outros pacientes, equipe, TV) ficam marcadas como *ambiente* e não entram no prontuário.
5. **Revisão** – formulário preenchido com selo de confiança e o **trecho de origem** de cada campo; aba de transcrição para corrigir falante/texto e reaplicar a extração. Salvar exige confirmação.
6. **Pesquisa integrada** – compara o paciente com os estudos cadastrados (patologia/CID, idade, sexo, critérios de exclusão) e envia ao coordenador: **nome do paciente, patologia, fisioterapeuta avaliador, setor/leito e se entra ou não no estudo** (por e-mail automático, WhatsApp ou e-mail manual).

Use **“Testar com exemplo”** na tela inicial para ver o fluxo completo sem microfone.

## O que é extraído automaticamente

Identificação (nome, prontuário, data de nascimento, idade, leito), diagnóstico principal + **CID-10**, diagnósticos secundários, comorbidades referidas **e negadas**, medicamentos, queixa principal, tempo de evolução, relato do paciente, sintomas referidos/negados, dor (EVA e local), quedas, PA, FC, FR, SpO₂, temperatura, peso, altura, IMC, suporte de O₂/ventilatório, marcha/dispositivo auxiliar, força muscular (graus), ADM, MRC, Barthel, Berg, MIF, TC6, TUG, Borg, mMRC, Glasgow, conduta e objetivos.

Lista completa: [`docs/DICIONARIO_DE_DADOS.md`](docs/DICIONARIO_DE_DADOS.md). Regras de segurança: [`docs/GUARDRAILS.md`](docs/GUARDRAILS.md).

**Dica para a equipe:** dite em voz alta o que for medido – “pressão arterial doze por oito”, “saturação noventa e cinco”, “Berg trinta e oito”, “força grau três no membro superior direito”.

## Banco de dados e Big Data

| Saída | Conteúdo | Uso |
|---|---|---|
| **Planilha completa (.xlsx)** | Abas *Avaliações*, *Transcrições*, *Notificações*, *Dicionário* | Equipe assistencial |
| **CSV identificado** | Uma linha por avaliação (abre no Excel em pt-BR) | Equipe assistencial |
| **Base pseudonimizada (.csv)** | Sem nome, prontuário, nascimento, leito, avaliador e textos livres; paciente identificado por código SHA-256 com chave secreta do serviço; idade em faixa etária | Pesquisa / Big Data |
| **Google Planilhas (opcional)** | Planilha central única com as avaliações de toda a equipe | Consolidação |
| **Backup .json** | Tudo, para trocar de aparelho | Segurança |

Cada linha guarda também: campos preenchidos automaticamente, campos corrigidos, alertas de guardrail, qualidade da separação de vozes e versões do app/NLP – útil para auditar e publicar a acurácia do sistema.

## Publicar de graça no GitHub (sem créditos)

1. Crie uma conta em github.com e um repositório (ex.: `fisiovoz`), **privado se preferir**.
2. Envie estes arquivos (botão *Add file → Upload files* funciona, sem precisar de terminal).
3. *Settings → Pages → Build and deployment → Source: GitHub Actions*.
4. O workflow `.github/workflows/deploy.yml` roda os testes e publica. O endereço fica como `https://SEU-USUARIO.github.io/fisiovoz/`.
5. No celular, abra o endereço no **Chrome (Android)** ou **Safari (iOS)** → menu → **Adicionar à tela inicial**.
6. Em **Configurações**, informe nome, CREFITO e setor, e toque em **Baixar modelo agora** (no Wi-Fi, ~80 MB, uma única vez).

> Microfone exige HTTPS – o GitHub Pages já fornece. Para testar no computador: `npm start` e abra `http://localhost:8080`.
> Repositório privado com Pages requer plano pago do GitHub; com repositório público, o **código** fica público, mas **nenhum dado de paciente** vai para o GitHub – os dados ficam no aparelho e na planilha do serviço.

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
js/speaker.js      alinhamento de vozes: MFCC + pitch, perfis, rótulo fisio/paciente/ambiente
js/asr-worker.js   Whisper (Transformers.js) em Web Worker – WebGPU ou CPU
js/nlp.js          NLP clínico pt-BR por regras + guardrails (negação, perguntas, faixas, evidências)
js/research.js     pré-triagem de elegibilidade e mensagens aos coordenadores
js/export.js       .xlsx/.csv, base pseudonimizada, dicionário
js/db.js           IndexedDB (offline) + auditoria + backup
js/sync.js         envio ao Google Apps Script
apps-script/Code.gs  backend gratuito (planilha + e-mail)
tests/             testes (node --test) – NLP, guardrails, pesquisa e separação de vozes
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
