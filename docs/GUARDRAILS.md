# Guardrails do NLP clínico – FisioVoz

O objetivo dos guardrails é garantir que **nada entre no prontuário ou no banco de dados sem evidência literal na fala e sem a revisão do fisioterapeuta**. Cada regra abaixo tem teste automatizado em `tests/` (rode `npm test`).

## 1. Antes da transcrição – controle da fonte
| # | Guardrail | Como funciona | Onde |
|---|---|---|---|
| G1 | **Consentimento obrigatório** | A gravação só começa após registrar o consentimento (verbal, TCLE ou responsável legal). | `app.js` → etapa 1 |
| G2 | **Alinhamento de vozes** | Antes da sessão gravamos ruído do ambiente + voz do fisioterapeuta + voz do paciente (+ acompanhante). Cada janela de 1 s da gravação é comparada a esses perfis (MFCC + pitch). | `speaker.js` |
| G3 | **Exclusão de vozes do ambiente** | Janela longe de todos os perfis → falante `ambiente`. O texto desse trecho é **riscado e excluído** da extração. Rigor ajustável (rígido/padrão/tolerante). | `speaker.js` `atribuirJanelas` |
| G4 | **Índice de separação** | Se as vozes calibradas forem parecidas demais, o app avisa (separação baixa) antes de gravar. | `qualidadeSeparacao` |
| G2b | **Ordem fixa da calibração** | 1º ruído → 2º fisioterapeuta → 3º paciente → 4º acompanhante; cada etapa só libera após a anterior. Se o ruído for regravado, as vozes da sessão são refeitas. | `app.js` etapa 2 |
| G2c | **Remoção do ruído da sala** | Subtração espectral com o perfil do 1º teste + corte fora da faixa de voz (80–7000 Hz), aplicada às amostras de voz e à gravação. Mede o quanto cada voz se destaca do ruído (dB) e pede para regravar se estiver baixo. | `denoise.js` |
| G3b | **Filtro de vozes** | Só os trechos do fisioterapeuta/paciente/acompanhante são enviados ao Whisper. Texto que o transcritor produzir fora desses trechos é marcado como ambiente. | `denoise.js` `compactar`, `speaker.js` `rotularSegmentos` |
| G3c | **Adaptação à sala** | 2º passe recalcula as vozes com os trechos de alta certeza da própria sessão. | `speaker.js` `atribuirJanelas` |
| G5 | **Processamento local** | Whisper roda no aparelho; o áudio não sai do celular e, por padrão, nem é guardado. | `asr-worker.js` |

## 2. Durante a extração – controle do conteúdo
| # | Guardrail | Exemplo |
|---|---|---|
| G6 | **Filtro de alucinações do transcritor** | “Legendas pela comunidade Amara.org”, “Obrigado por assistir”, repetições em laço → descartados. |
| G7 | **Negação** | “Nega diabetes, hipertensão e dislipidemia” → as três vão para *comorbidades negadas*. “Sem dor no joelho, tenho hipertensão” → HAS afirmada. |
| G8 | **Pergunta não é afirmação** | “O senhor teve AVC?” só vira diagnóstico se o paciente responder “sim”. Sem resposta → alerta “apenas perguntado”. Termos de contexto (“caiu **depois do AVC**?”) não são tratados como perguntados. |
| G9 | **Suspeita não é diagnóstico** | “Suspeita de pneumonia” → alerta, não preenche o diagnóstico. |
| G10 | **Faixas fisiológicas** | SpO₂ 50–100, FC 20–250, PA sistólica 50–260, EVA 0–10, Berg 0–56 etc. Fora da faixa → rejeitado com alerta. Diastólica ≥ sistólica → descartado. |
| G11 | **Valores divergentes** | Duas saturações diferentes → usa a primeira, marca confiança *baixa* e alerta. |
| G12 | **Nome só do paciente** | O nome do paciente só é capturado da fala do paciente/acompanhante (“meu nome é…”) ou de ditado explícito (“nome do paciente é…”). O fisioterapeuta se apresentando não é confundido. |
| G13 | **Sem inferência demográfica** | Sexo não é inferido pelo nome nem por “o senhor/a senhora”. Só declaração explícita. |
| G14 | **Rastreabilidade** | Cada valor guarda o trecho de origem, quem falou e o tempo (“Ver trecho de origem”). |
| G15 | **Confiança por campo** | alta (gatilho explícito), média (contexto/pergunta-resposta), baixa (divergente/resumo). |

## 3. Depois da extração – controle humano
| # | Guardrail |
|---|---|
| G16 | O fisioterapeuta pode corrigir o falante e o texto de qualquer trecho e **reaplicar a extração** (campos editados à mão são preservados). |
| G17 | **Salvar exige confirmação explícita** (“Revisei a transcrição e os dados…”). |
| G18 | Campos obrigatórios (nome, prontuário, diagnóstico) e faixas numéricas são validados antes de salvar. |
| G19 | Planilha registra quais campos foram automáticos, quais foram editados e todos os alertas – permite medir a acurácia do NLP ao longo do tempo. |
| G20 | **Auditoria**: criação, edição, exclusão, exportação e notificações ficam registradas (store `auditoria`). |
| G22 | Roteiro específico da patologia usa o mesmo motor com negação, pergunta e resposta e exclusão de vozes do ambiente; respostas padronizadas por opções. Patologia sugerida pelo diagnóstico fica marcada como “sugerida” até o fisioterapeuta confirmar. |
| G23 | **Aviso ao pesquisador só com aceite** do paciente para contato; nunca para avaliações de demonstração. Reenvio pela fila é idempotente (o Apps Script ignora IDs já enviados), então não há e-mail duplicado. |
| G24 | **Resposta do pesquisador assinada** (HMAC com o TOKEN) e confirmada numa página, o que evita registro falso por link adulterado ou por antivírus que abre links automaticamente. |
| G25 | **Completude antes de salvar**: o fisioterapeuta vê o que não foi captado e pode gravar um complemento. Campos editados à mão são preservados ao somar o complemento. |
| G26 | **Rascunho da gravação** guardado no aparelho a cada 15 s; o rascunho só é apagado quando a avaliação correspondente é salva. |
| G21 | Pesquisa: só notifica se o paciente aceitou contato; triagem é rotulada como **pré-triagem** e critérios de exclusão respeitam negação. |

## Limitações conhecidas (seja transparente com a equipe)
- A remoção de ruído atua sobre o barulho **constante**. Ruídos súbitos (alarme, porta) e vozes de terceiros são tratados pelo filtro de vozes, não pela subtração.
- A separação de vozes é uma heurística leve (sem servidor). Ambientes muito ruidosos ou vozes parecidas reduzem a precisão – por isso a revisão por trecho existe.
- O NLP é baseado em regras e dicionários (`DIAGNOSTICOS`, `COMORBIDADES`, `MEDICAMENTOS` em `js/nlp.js`). Termos fora do dicionário não são reconhecidos – amplie-os conforme o perfil do serviço.
- Whisper pode errar nomes próprios e números; tudo passa pela revisão.

## Como medir e melhorar
1. Exporte a planilha e compare `campos_auto` × `campos_editados`: a taxa de edição por campo é o seu indicador de erro.
2. Adicione frases reais (anonimizadas) que falharam como casos em `tests/nlp.test.mjs` e ajuste as regras.
3. Versione o NLP (`NLP_VERSAO`) – a versão vai para cada linha da planilha.
