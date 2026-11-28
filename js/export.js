// Exportação: planilha identificada (.xlsx/.csv) e base pseudonimizada para Big Data.
import { CAMPOS, META, APP_VERSAO, faixaEtaria } from './schema.js';
import { NLP_VERSAO, FALANTES } from './nlp.js';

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

const COLUNAS = [...META.slice(0, 5), ...CAMPOS, ...META.slice(5)];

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
  for (const r of registros) {
    const v = r.valores || {};
    const chave = String(v.prontuario || v.paciente_nome || r.id).toLowerCase().replace(/\s+/g, '');
    const o = {
      id_paciente_pseudo: (await sha256(salt + '|' + chave)).slice(0, 16),
      id_avaliacao_pseudo: (await sha256(salt + '|av|' + r.id)).slice(0, 16),
      ano_mes_avaliacao: String(r.criado_em || '').slice(0, 7),
      faixa_etaria: faixaEtaria(v.idade),
    };
    for (const c of CAMPOS) {
      if (c.pii || TEXTO_LIVRE.has(c.key)) continue;
      o[c.key] = v[c.key] ?? '';
    }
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
  const cols = Object.keys(linhas[0]);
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
