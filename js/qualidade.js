// =============================================================================
// Qualidade da captação e organização longitudinal
// -----------------------------------------------------------------------------
// completude(): o que já foi captado e o que ainda falta perguntar – mostrado na
//   revisão ANTES de salvar, para o fisioterapeuta gravar um complemento enquanto
//   o paciente ainda está presente.
// historico()/evolucao(): agrupa as avaliações do mesmo paciente (inicial,
//   reavaliações, alta) e calcula a evolução das medidas – base do repositório
//   longitudinal (Big Data).
// =============================================================================

// Itens essenciais da avaliação (peso igual). "grupo" = basta um dos campos.
export const ESSENCIAIS = [
  { rotulo: 'Nome do paciente', campos: ['paciente_nome'] },
  { rotulo: 'Prontuário', campos: ['prontuario'] },
  { rotulo: 'Idade', campos: ['idade'] },
  { rotulo: 'Sexo', campos: ['sexo'] },
  { rotulo: 'Diagnóstico', campos: ['diagnostico_principal'] },
  { rotulo: 'Queixa principal', campos: ['queixa_principal'] },
  { rotulo: 'Tempo de evolução', campos: ['tempo_evolucao'] },
  { rotulo: 'Comorbidades (ou negadas)', campos: ['comorbidades', 'comorbidades_negadas'] },
  { rotulo: 'Medicamentos', campos: ['medicamentos'] },
  { rotulo: 'Alergias', campos: ['alergias'] },
  { rotulo: 'Dor (EVA)', campos: ['dor_eva'] },
  { rotulo: 'Pressão arterial', campos: ['pa_sistolica'] },
  { rotulo: 'Frequência cardíaca', campos: ['fc'] },
  { rotulo: 'SpO₂', campos: ['spo2'] },
  { rotulo: 'Marcha / dispositivo', campos: ['dispositivo_auxiliar'] },
  { rotulo: 'Funcionalidade prévia', campos: ['funcionalidade_previa'] },
  { rotulo: 'Conduta', campos: ['conduta'] },
];

const preenchido = (v) => v !== '' && v != null && String(v).trim() !== '';

/**
 * @param {object} valores campos do formulário
 * @param {Array<{id, pergunta}>} roteiro perguntas específicas da patologia
 * @param {object} respostasRoteiro {id: valor}
 */
export function completude(valores, roteiro = [], respostasRoteiro = {}) {
  const faltando = [];
  let ok = 0;
  for (const e of ESSENCIAIS) {
    if (e.campos.some((c) => preenchido(valores?.[c]))) ok++;
    else faltando.push(e.rotulo);
  }
  const faltandoEsp = roteiro.filter((it) => !preenchido(respostasRoteiro?.[it.id])).map((it) => it.pergunta);
  const total = ESSENCIAIS.length + roteiro.length;
  const feitos = ok + (roteiro.length - faltandoEsp.length);
  const pct = total ? Math.round((feitos / total) * 100) : 0;
  return { pct, faltando, faltandoEsp, nivel: pct >= 85 ? 'ok' : pct >= 60 ? 'aviso' : 'erro' };
}

/** Chave do paciente (prontuário, ou nome normalizado se não houver prontuário). */
export function chavePaciente(valores) {
  const p = String(valores?.prontuario || '').replace(/\D/g, '');
  if (p) return 'p:' + p;
  const n = String(valores?.paciente_nome || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
  return n ? 'n:' + n : '';
}

/** Avaliações do mesmo paciente, em ordem cronológica, com número e dias desde a 1ª. */
export function historico(registros, chave) {
  const lista = registros.filter((r) => chavePaciente(r.valores) === chave)
    .sort((a, b) => String(a.criado_em).localeCompare(String(b.criado_em)));
  const t0 = lista.length ? new Date(lista[0].criado_em).getTime() : 0;
  return lista.map((r, i) => ({ registro: r, numero: i + 1, dias: Math.round((new Date(r.criado_em).getTime() - t0) / 86400000) }));
}

// Medidas acompanhadas na evolução. melhora: +1 se maior é melhor, -1 se menor é melhor.
export const MEDIDAS = [
  { key: 'dor_eva', rotulo: 'Dor (EVA)', melhora: -1 },
  { key: 'berg', rotulo: 'Berg', melhora: 1 },
  { key: 'barthel', rotulo: 'Barthel', melhora: 1 },
  { key: 'mif', rotulo: 'MIF', melhora: 1 },
  { key: 'tc6_m', rotulo: 'TC6 (m)', melhora: 1 },
  { key: 'tug_s', rotulo: 'TUG (s)', melhora: -1 },
  { key: 'mrc_soma', rotulo: 'MRC', melhora: 1 },
  { key: 'mmrc', rotulo: 'mMRC', melhora: -1 },
  { key: 'borg', rotulo: 'Borg', melhora: -1 },
  { key: 'spo2', rotulo: 'SpO₂ (%)', melhora: 1 },
  { key: 'fc', rotulo: 'FC (bpm)', melhora: 0 },
  { key: 'pa_sistolica', rotulo: 'PA sistólica', melhora: 0 },
];

/** Evolução das medidas entre a primeira e a última avaliação em que foram registradas. */
export function evolucao(hist) {
  const out = [];
  for (const m of MEDIDAS) {
    const pts = hist.map((h) => ({ n: h.numero, v: h.registro.valores?.[m.key] })).filter((p) => preenchido(p.v)).map((p) => ({ ...p, v: Number(p.v) }));
    if (!pts.length) continue;
    const ini = pts[0].v, fim = pts[pts.length - 1].v;
    const dif = Math.round((fim - ini) * 10) / 10;
    const sentido = pts.length < 2 || dif === 0 || m.melhora === 0 ? 'estavel' : Math.sign(dif) === m.melhora ? 'melhora' : 'piora';
    out.push({ ...m, valores: pts, inicial: ini, atual: fim, diferenca: dif, sentido });
  }
  return out;
}
