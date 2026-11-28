# Dicionário de dados – FisioVoz

Gerado automaticamente a partir de `js/schema.js`. A coluna **Pseudonimizada** indica se a variável permanece na base para pesquisa/Big Data.

| Variável | Descrição | Seção | Tipo | Faixa válida | Pseudonimizada |
|---|---|---|---|---|---|
| `id` | ID da avaliação | Metadados | text |  | mantida |
| `criado_em` | Data/hora da avaliação | Metadados | text |  | mantida |
| `fisioterapeuta` | Fisioterapeuta avaliador | Metadados | text |  | removida |
| `crefito` | CREFITO | Metadados | text |  | removida |
| `consentimento` | Consentimento registrado | Metadados | text |  | mantida |
| `duracao_audio_s` | Duração do áudio (s) | Metadados | text |  | mantida |
| `segmentos_total` | Segmentos transcritos | Metadados | text |  | mantida |
| `segmentos_excluidos` | Segmentos excluídos (ambiente/ruído) | Metadados | text |  | mantida |
| `separacao_vozes` | Qualidade da separação de vozes | Metadados | text |  | mantida |
| `filtro_vozes` | Filtro de vozes (áudio enviado à transcrição) | Metadados | text |  | mantida |
| `patologia_repositorio` | Patologia (repositório) | Metadados | text |  | mantida |
| `area` | Área | Metadados | text |  | mantida |
| `anamnese_especifica` | Anamnese específica da patologia | Metadados | text |  | mantida |
| `campos_auto` | Campos preenchidos automaticamente | Metadados | text |  | mantida |
| `campos_editados` | Campos corrigidos pelo fisioterapeuta | Metadados | text |  | mantida |
| `alertas_guardrail` | Alertas de guardrail | Metadados | text |  | mantida |
| `modelo_asr` | Modelo de transcrição | Metadados | text |  | mantida |
| `versao_app` | Versão do app / NLP | Metadados | text |  | mantida |
| `tipo_avaliacao` | Tipo de avaliação | Identificação | select |  | mantida |
| `paciente_nome` | Nome do paciente | Identificação | text |  | removida |
| `prontuario` | Nº do prontuário / registro | Identificação | text |  | removida |
| `data_nascimento` | Data de nascimento | Identificação | text |  | removida |
| `idade` | Idade (anos) | Identificação | number | 0–120 | mantida |
| `sexo` | Sexo | Identificação | select |  | mantida |
| `setor` | Setor | Identificação | text |  | mantida |
| `leito` | Leito | Identificação | text |  | removida |
| `diagnostico_principal` | Diagnóstico clínico / patologia principal | Diagnóstico e antecedentes | text |  | mantida |
| `cid10` | CID-10 (principal) | Diagnóstico e antecedentes | text |  | mantida |
| `diagnosticos_secundarios` | Diagnósticos secundários | Diagnóstico e antecedentes | text |  | mantida |
| `cids_secundarios` | CID-10 secundários | Diagnóstico e antecedentes | text |  | mantida |
| `comorbidades` | Comorbidades (referidas) | Diagnóstico e antecedentes | text |  | mantida |
| `comorbidades_negadas` | Comorbidades negadas | Diagnóstico e antecedentes | text |  | mantida |
| `medicamentos` | Medicamentos em uso | Diagnóstico e antecedentes | text |  | mantida |
| `queixa_principal` | Queixa principal | Anamnese comum | textarea |  | removida |
| `tempo_evolucao` | Tempo de evolução | Anamnese comum | text |  | mantida |
| `hda` | Relato do paciente (HDA) | Anamnese comum | textarea |  | removida |
| `sintomas` | Sintomas referidos | Anamnese comum | text |  | mantida |
| `sintomas_negados` | Sintomas negados | Anamnese comum | text |  | mantida |
| `dor_eva` | Dor – EVA (0 a 10) | Anamnese comum | number | 0–10 | mantida |
| `dor_local` | Localização da dor | Anamnese comum | text |  | mantida |
| `quedas` | Quedas | Anamnese comum | text |  | mantida |
| `cirurgias_previas` | Cirurgias prévias | Anamnese comum | text |  | mantida |
| `alergias` | Alergias | Anamnese comum | text |  | mantida |
| `atividade_fisica` | Atividade física / hábitos | Anamnese comum | text |  | mantida |
| `ocupacao` | Ocupação | Anamnese comum | text |  | mantida |
| `moradia` | Moradia (com quem mora, escadas) | Anamnese comum | text |  | mantida |
| `funcionalidade_previa` | Funcionalidade prévia | Anamnese comum | text |  | mantida |
| `pa_sistolica` | PA sistólica (mmHg) | Sinais vitais e antropometria | number | 50–260 | mantida |
| `pa_diastolica` | PA diastólica (mmHg) | Sinais vitais e antropometria | number | 20–160 | mantida |
| `fc` | FC (bpm) | Sinais vitais e antropometria | number | 20–250 | mantida |
| `fr` | FR (irpm) | Sinais vitais e antropometria | number | 4–70 | mantida |
| `spo2` | SpO₂ (%) | Sinais vitais e antropometria | number | 50–100 | mantida |
| `temperatura` | Temperatura (°C) | Sinais vitais e antropometria | number | 30–43 | mantida |
| `peso` | Peso (kg) | Sinais vitais e antropometria | number | 1–350 | mantida |
| `altura` | Altura (m) | Sinais vitais e antropometria | number | 0.4–2.3 | mantida |
| `imc` | IMC (kg/m²) | Sinais vitais e antropometria | number | 8–90 | mantida |
| `oxigenoterapia` | Suporte de O₂ / ventilatório | Sinais vitais e antropometria | text |  | mantida |
| `dispositivo_auxiliar` | Marcha / dispositivo auxiliar | Avaliação funcional | text |  | mantida |
| `forca_muscular` | Força muscular (graus citados) | Avaliação funcional | textarea |  | mantida |
| `mrc_soma` | MRC – soma (0–60) | Avaliação funcional | number | 0–60 | mantida |
| `adm` | Amplitude de movimento (ADM) | Avaliação funcional | textarea |  | mantida |
| `barthel` | Índice de Barthel (0–100) | Avaliação funcional | number | 0–100 | mantida |
| `berg` | Escala de Berg (0–56) | Avaliação funcional | number | 0–56 | mantida |
| `mif` | MIF (18–126) | Avaliação funcional | number | 18–126 | mantida |
| `tc6_m` | TC6 – distância (m) | Avaliação funcional | number | 0–1200 | mantida |
| `tug_s` | TUG (s) | Avaliação funcional | number | 1–300 | mantida |
| `borg` | Borg | Avaliação funcional | number | 0–20 | mantida |
| `mmrc` | Dispneia mMRC (0–4) | Avaliação funcional | number | 0–4 | mantida |
| `glasgow` | Glasgow (3–15) | Avaliação funcional | number | 3–15 | mantida |
| `conduta` | Conduta | Plano fisioterapêutico | textarea |  | removida |
| `objetivos` | Objetivos | Plano fisioterapêutico | textarea |  | removida |
| `observacoes` | Observações do fisioterapeuta | Plano fisioterapêutico | textarea |  | removida |

Variáveis adicionais da base pseudonimizada: `id_paciente_pseudo` (SHA-256 com chave secreta do serviço, permite acompanhar o mesmo paciente), `id_avaliacao_pseudo`, `ano_mes_avaliacao`, `faixa_etaria`, `n_campos_editados`, `versao_nlp`.
