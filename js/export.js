// Exportação: planilha identificada (.xlsx/.csv) e base pseudonimizada para Big Data.
import { CAMPOS, META, APP_VERSAO, faixaEtaria } from './schema.js';
import { NLP_VERSAO, FALANTES } from './nlp.js';
import { chavePaciente, historico } from './qualidade.js';

/** Converte o registro salvo em uma linha plana (chave -> valor). */
export function achatar(r) {
  const v = r.valores || {};
  const linha = {
    id: r.id,
    criado_em: r.criado_em,
    fisioterapeuta: r.fisioterapeuta,
    crefito: r.crefito,
    consentimento: r.consentimento?.gravacao ? `Sim (${r.consentimento.tipo || 'verbal'})` : 'Não',
    duracao_audio_s: r.duracao_audio_s ?? '',
    segmentos_total: r.segmentos?.length ?? 0,
    segmentos_excluidos: (r.segmentos || []).filter((s) => s.falante === 'ambiente' || s.excluido).length,
    separacao_vozes: r.separacao ? `${r.separacao.rotulo} (${r.separacao.indice})` : 'sem calibração',
    filtro_vozes: r.portao ? `${Math.round(r.portao.mantidos)} s de ${Math.round(r.portao.total)} s` : 'desligado',
    patologia_repositorio: r.patologia_nome || '',
    area: r.patologia_area || '',
    anamnese_especifica: (r.roteiro || []).filter((x) => x.valor !== '' && x.valor != null).map((x) => `${x.pergunta} ${x.valor}`).join(' | '),
    campos_auto: (r.camposAuto || []).join(', '),
    campos_editados: (r.editados || []).join(', '),
    alertas_guardrail: (r.alertas || []).map((a) => a.msg).join(' | '),
    modelo_asr: r.modelo_asr || '',
    versao_app: `${APP_VERSAO} / NLP ${NLP_VERSAO}`,
  };
  for (const c of CAMPOS) linha[c.key] = v[c.key] ?? '';
  return linha;
}

function comRotulos(linha, colunas) {
  const o = {};
  for (const c of colunas) o[c.label] = linha[c.key] ?? '';
  return o;
}

const META_ID = META.filter((m) => ['id', 'criado_em', 'fisioterapeuta', 'crefito', 'consentimento', 'patologia_repositorio', 'area'].includes(m.key));
const COLUNAS = [...META_ID, ...CAMPOS, ...META.filter((m) => !META_ID.includes(m))];

/** Formato longo da anamnese específica: uma linha por pergunta respondida (ideal para Big Data por patologia). */
export function linhasAnamneseEspecifica(registros) {
  const out = [];
  for (const r of registros) for (const x of r.roteiro || []) {
    out.push({ 'ID da avaliação': r.id, Data: r.criado_em, Patologia: r.patologia_nome || '', Área: r.patologia_area || '', Item: x.id, Pergunta: x.pergunta, Resposta: x.valor ?? '' });
  }
  return out;
}

export function linhasIdentificadas(registros) {
  return registros.map((r) => comRotulos(achatar(r), COLUNAS));
}

export function linhasTranscricao(registros) {
  const out = [];
  for (const r of registros) for (const s of r.segmentos || []) {
    out.push({
      'ID da avaliação': r.id,
      'Início (s)': s.inicio != null ? Math.round(s.inicio * 10) / 10 : '',
      'Fim (s)': s.fim != null ? Math.round(s.fim * 10) / 10 : '',
      Falante: FALANTES[s.falante] || s.falante,
      'Usado na extração': s.falante === 'ambiente' || s.excluido ? 'Não' : 'Sim',
      Texto: s.texto,
    });
  }
  return out;
}

export function linhasNotificacoes(notifs) {
  return notifs.map((n) => ({
    'ID da notificação': n.id,
    'ID da avaliação': n.avaliacaoId,
    Data: n.criado_em,
    Estudo: n.estudoTitulo,
    Diretório: n.diretorio || '',
    Coordenador: n.coordenador,
    'E-mail': n.email || '',
    Status: n.statusTexto,
    Motivos: (n.motivos || []).join(' | '),
    Canal: (n.canais || []).join(', '),
  }));
}

// Campos removidos na base de pesquisa: identificadores e textos livres (podem conter nomes).
const TEXTO_LIVRE = new Set(['queixa_principal', 'hda', 'conduta', 'objetivos', 'observacoes']);

async function sha256(txt) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txt));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Base pseudonimizada (LGPD art. 13): sem nome, prontuário, data de nascimento, leito, avaliador e textos livres. */
export async function linhasPseudonimizadas(registros, salt) {
  const out = [];
  // posição de cada avaliação na linha do tempo do paciente (estudos longitudinais)
  const ordem = {};
  for (const ch of new Set(registros.map((r) => chavePaciente(r.valores)).filter(Boolean))) {
    for (const h of historico(registros, ch)) ordem[h.registro.id] = h;
  }
  for (const r of registros) {
    const v = r.valores || {};
    const chave = chavePaciente(v) || 'av:' + r.id;
    const o = {
      id_paciente_pseudo: (await sha256(salt + '|' + chave)).slice(0, 16),
      id_avaliacao_pseudo: (await sha256(salt + '|av|' + r.id)).slice(0, 16),
      ano_mes_avaliacao: String(r.criado_em || '').slice(0, 7),
      numero_avaliacao_paciente: ordem[r.id]?.numero ?? 1,
      dias_desde_primeira_avaliacao: ordem[r.id]?.dias ?? 0,
      faixa_etaria: faixaEtaria(v.idade),
    };
    for (const c of CAMPOS) {
      if (c.pii || TEXTO_LIVRE.has(c.key)) continue;
      o[c.key] = v[c.key] ?? '';
    }
    o.patologia_repositorio = r.patologia_nome || '';
    o.area = r.patologia_area || '';
    // respostas categóricas (com opções definidas) do roteiro específico – sem texto livre
    for (const x of r.roteiro || []) if (x.categorico && x.valor) o[`esp.${r.patologia_id}.${x.id}`] = x.valor;
    o.separacao_vozes = r.separacao?.rotulo || 'sem calibração';
    o.n_campos_editados = (r.editados || []).length;
    o.versao_nlp = NLP_VERSAO;
    out.push(o);
  }
  return out;
}

// ---------------------------------------------------------------- arquivos
export function paraCSV(linhas) {
  if (!linhas.length) return '﻿';
  const cols = [...new Set(linhas.flatMap((l) => Object.keys(l)))];
  const esc = (x) => {
    const s = String(x ?? '');
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [cols.map(esc).join(';'), ...linhas.map((l) => cols.map((c) => esc(l[c])).join(';'))].join('\r\n');
}

export function baixar(nome, conteudo, tipo = 'text/plain') {
  const blob = conteudo instanceof Blob ? conteudo : new Blob([conteudo], { type: tipo });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: nome });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

let _xlsx;
function carregarXLSX() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  if (_xlsx) return _xlsx;
  _xlsx = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
    s.onload = () => resolve(window.XLSX);
    s.onerror = () => { _xlsx = null; reject(new Error('Não foi possível carregar o gerador de .xlsx (sem internet?). Use CSV.')); };
    document.head.appendChild(s);
  });
  return _xlsx;
}

/** Gera .xlsx com várias abas. abas: { 'Nome da aba': linhas[] } */
export async function baixarXLSX(nome, abas) {
  const XLSX = await carregarXLSX();
  const wb = XLSX.utils.book_new();
  for (const [aba, linhas] of Object.entries(abas)) {
    const ws = XLSX.utils.json_to_sheet(linhas.length ? linhas : [{ '(vazio)': '' }]);
    XLSX.utils.book_append_sheet(wb, ws, aba.slice(0, 31));
  }
  const arr = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  baixar(nome, new Blob([arr], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
}

export function linhasDicionario() {
  return [...META, ...CAMPOS].map((c) => ({
    Variável: c.key,
    Descrição: c.label,
    Seção: c.secao || 'Metadados',
    Tipo: c.tipo || 'text',
    'Faixa válida': c.min != null ? `${c.min}–${c.max}` : '',
    'Dado identificável (removido na base pseudonimizada)': c.pii || TEXTO_LIVRE.has(c.key) ? 'Sim' : 'Não',
  }));
}
