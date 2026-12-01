// Esquema único da ficha de avaliação fisioterapêutica.
// É usado pelo formulário, pela extração (NLP), pela planilha e pelo dicionário de dados.
// pii: true  -> dado identificável; removido na exportação pseudonimizada (Big Data).

export const APP_VERSAO = '1.3.0';

export const SECOES = [
  'Identificação',
  'Diagnóstico e antecedentes',
  'Anamnese comum',
  'Sinais vitais e antropometria',
  'Avaliação funcional',
  'Plano fisioterapêutico',
];

export const CAMPOS = [
  // Identificação
  { key: 'tipo_avaliacao', label: 'Tipo de avaliação', secao: 'Identificação', tipo: 'select', opcoes: ['Avaliação inicial', 'Reavaliação', 'Alta'] },
  { key: 'paciente_nome', label: 'Nome do paciente', secao: 'Identificação', tipo: 'text', obrigatorio: true, pii: true },
  { key: 'prontuario', label: 'Nº do prontuário / registro', secao: 'Identificação', tipo: 'text', obrigatorio: true, pii: true },
  { key: 'data_nascimento', label: 'Data de nascimento', secao: 'Identificação', tipo: 'text', pii: true, dica: 'dd/mm/aaaa' },
  { key: 'idade', label: 'Idade (anos)', secao: 'Identificação', tipo: 'number', min: 0, max: 120 },
  { key: 'sexo', label: 'Sexo', secao: 'Identificação', tipo: 'select', opcoes: ['', 'Feminino', 'Masculino', 'Outro / não informado'] },
  { key: 'setor', label: 'Setor', secao: 'Identificação', tipo: 'text' },
  { key: 'leito', label: 'Leito', secao: 'Identificação', tipo: 'text', pii: true },

  // Diagnóstico
  { key: 'diagnostico_principal', label: 'Diagnóstico clínico / patologia principal', secao: 'Diagnóstico e antecedentes', tipo: 'text', obrigatorio: true },
  { key: 'cid10', label: 'CID-10 (principal)', secao: 'Diagnóstico e antecedentes', tipo: 'text' },
  { key: 'diagnosticos_secundarios', label: 'Diagnósticos secundários', secao: 'Diagnóstico e antecedentes', tipo: 'text' },
  { key: 'cids_secundarios', label: 'CID-10 secundários', secao: 'Diagnóstico e antecedentes', tipo: 'text' },
  { key: 'comorbidades', label: 'Comorbidades (referidas)', secao: 'Diagnóstico e antecedentes', tipo: 'text' },
  { key: 'comorbidades_negadas', label: 'Comorbidades negadas', secao: 'Diagnóstico e antecedentes', tipo: 'text' },
  { key: 'medicamentos', label: 'Medicamentos em uso', secao: 'Diagnóstico e antecedentes', tipo: 'text' },

  // Anamnese
  { key: 'queixa_principal', label: 'Queixa principal', secao: 'Anamnese comum', tipo: 'textarea' },
  { key: 'tempo_evolucao', label: 'Tempo de evolução', secao: 'Anamnese comum', tipo: 'text' },
  { key: 'hda', label: 'Relato do paciente (HDA)', secao: 'Anamnese comum', tipo: 'textarea' },
  { key: 'sintomas', label: 'Sintomas referidos', secao: 'Anamnese comum', tipo: 'text' },
  { key: 'sintomas_negados', label: 'Sintomas negados', secao: 'Anamnese comum', tipo: 'text' },
  { key: 'dor_eva', label: 'Dor – EVA (0 a 10)', secao: 'Anamnese comum', tipo: 'number', min: 0, max: 10 },
  { key: 'dor_local', label: 'Localização da dor', secao: 'Anamnese comum', tipo: 'text' },
  { key: 'quedas', label: 'Quedas', secao: 'Anamnese comum', tipo: 'text' },
  { key: 'cirurgias_previas', label: 'Cirurgias prévias', secao: 'Anamnese comum', tipo: 'text' },
  { key: 'alergias', label: 'Alergias', secao: 'Anamnese comum', tipo: 'text' },
  { key: 'atividade_fisica', label: 'Atividade física / hábitos', secao: 'Anamnese comum', tipo: 'text' },
  { key: 'ocupacao', label: 'Ocupação', secao: 'Anamnese comum', tipo: 'text' },
  { key: 'moradia', label: 'Moradia (com quem mora, escadas)', secao: 'Anamnese comum', tipo: 'text' },
  { key: 'funcionalidade_previa', label: 'Funcionalidade prévia', secao: 'Anamnese comum', tipo: 'text' },

  // Sinais vitais
  { key: 'pa_sistolica', label: 'PA sistólica (mmHg)', secao: 'Sinais vitais e antropometria', tipo: 'number', min: 50, max: 260 },
  { key: 'pa_diastolica', label: 'PA diastólica (mmHg)', secao: 'Sinais vitais e antropometria', tipo: 'number', min: 20, max: 160 },
  { key: 'fc', label: 'FC (bpm)', secao: 'Sinais vitais e antropometria', tipo: 'number', min: 20, max: 250 },
  { key: 'fr', label: 'FR (irpm)', secao: 'Sinais vitais e antropometria', tipo: 'number', min: 4, max: 70 },
  { key: 'spo2', label: 'SpO₂ (%)', secao: 'Sinais vitais e antropometria', tipo: 'number', min: 50, max: 100 },
  { key: 'temperatura', label: 'Temperatura (°C)', secao: 'Sinais vitais e antropometria', tipo: 'number', min: 30, max: 43, passo: 0.1 },
  { key: 'peso', label: 'Peso (kg)', secao: 'Sinais vitais e antropometria', tipo: 'number', min: 1, max: 350, passo: 0.1 },
  { key: 'altura', label: 'Altura (m)', secao: 'Sinais vitais e antropometria', tipo: 'number', min: 0.4, max: 2.3, passo: 0.01 },
  { key: 'imc', label: 'IMC (kg/m²)', secao: 'Sinais vitais e antropometria', tipo: 'number', min: 8, max: 90, passo: 0.1, calculado: true },
  { key: 'oxigenoterapia', label: 'Suporte de O₂ / ventilatório', secao: 'Sinais vitais e antropometria', tipo: 'text' },

  // Funcional
  { key: 'dispositivo_auxiliar', label: 'Marcha / dispositivo auxiliar', secao: 'Avaliação funcional', tipo: 'text' },
  { key: 'forca_muscular', label: 'Força muscular (graus citados)', secao: 'Avaliação funcional', tipo: 'textarea' },
  { key: 'mrc_soma', label: 'MRC – soma (0–60)', secao: 'Avaliação funcional', tipo: 'number', min: 0, max: 60 },
  { key: 'adm', label: 'Amplitude de movimento (ADM)', secao: 'Avaliação funcional', tipo: 'textarea' },
  { key: 'barthel', label: 'Índice de Barthel (0–100)', secao: 'Avaliação funcional', tipo: 'number', min: 0, max: 100 },
  { key: 'berg', label: 'Escala de Berg (0–56)', secao: 'Avaliação funcional', tipo: 'number', min: 0, max: 56 },
  { key: 'mif', label: 'MIF (18–126)', secao: 'Avaliação funcional', tipo: 'number', min: 18, max: 126 },
  { key: 'tc6_m', label: 'TC6 – distância (m)', secao: 'Avaliação funcional', tipo: 'number', min: 0, max: 1200 },
  { key: 'tug_s', label: 'TUG (s)', secao: 'Avaliação funcional', tipo: 'number', min: 1, max: 300, passo: 0.1 },
  { key: 'borg', label: 'Borg', secao: 'Avaliação funcional', tipo: 'number', min: 0, max: 20 },
  { key: 'mmrc', label: 'Dispneia mMRC (0–4)', secao: 'Avaliação funcional', tipo: 'number', min: 0, max: 4 },
  { key: 'glasgow', label: 'Glasgow (3–15)', secao: 'Avaliação funcional', tipo: 'number', min: 3, max: 15 },

  // Plano
  { key: 'conduta', label: 'Conduta', secao: 'Plano fisioterapêutico', tipo: 'textarea' },
  { key: 'objetivos', label: 'Objetivos', secao: 'Plano fisioterapêutico', tipo: 'textarea' },
  { key: 'observacoes', label: 'Observações do fisioterapeuta', secao: 'Plano fisioterapêutico', tipo: 'textarea' },
];

// Colunas de metadados que acompanham cada avaliação na planilha.
export const META = [
  { key: 'id', label: 'ID da avaliação' },
  { key: 'criado_em', label: 'Data/hora da avaliação' },
  { key: 'fisioterapeuta', label: 'Fisioterapeuta avaliador', pii: true },
  { key: 'crefito', label: 'CREFITO', pii: true },
  { key: 'consentimento', label: 'Consentimento registrado' },
  { key: 'duracao_audio_s', label: 'Duração do áudio (s)' },
  { key: 'segmentos_total', label: 'Segmentos transcritos' },
  { key: 'segmentos_excluidos', label: 'Segmentos excluídos (ambiente/ruído)' },
  { key: 'separacao_vozes', label: 'Qualidade da separação de vozes' },
  { key: 'filtro_vozes', label: 'Filtro de vozes (áudio enviado à transcrição)' },
  { key: 'patologia_repositorio', label: 'Patologia (repositório)' },
  { key: 'area', label: 'Área' },
  { key: 'anamnese_especifica', label: 'Anamnese específica da patologia' },
  { key: 'campos_auto', label: 'Campos preenchidos automaticamente' },
  { key: 'campos_editados', label: 'Campos corrigidos pelo fisioterapeuta' },
  { key: 'alertas_guardrail', label: 'Alertas de guardrail' },
  { key: 'modelo_asr', label: 'Modelo de transcrição' },
  { key: 'versao_app', label: 'Versão do app / NLP' },
];

export const CAMPO_POR_KEY = Object.fromEntries(CAMPOS.map((c) => [c.key, c]));

export function faixaEtaria(idade) {
  const n = Number(idade);
  if (!Number.isFinite(n) || idade === '' || idade == null) return '';
  if (n < 18) return '<18';
  if (n < 30) return '18-29';
  if (n < 40) return '30-39';
  if (n < 50) return '40-49';
  if (n < 60) return '50-59';
  if (n < 70) return '60-69';
  if (n < 80) return '70-79';
  return '80+';
}

export function calcularIMC(peso, altura) {
  const p = Number(peso), a = Number(altura);
  if (!(p > 0) || !(a > 0)) return '';
  const imc = p / (a * a);
  return imc >= 8 && imc <= 90 ? Math.round(imc * 10) / 10 : '';
}
