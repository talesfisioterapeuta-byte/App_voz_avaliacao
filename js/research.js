// =============================================================================
// Pesquisa integrada: triagem automática de elegibilidade e notificação dos
// coordenadores de cada estudo/diretório de pesquisa.
// A triagem é PRÉ-TRIAGEM: a elegibilidade final é sempre confirmada pelo
// pesquisador responsável, conforme o protocolo aprovado no CEP.
// =============================================================================
import { norm, buscarTermos, prepararSegmentos } from './nlp.js';

export const STATUS = {
  elegivel: 'Potencialmente elegível',
  verificar: 'Verificar critérios',
  inelegivel: 'Não elegível',
  sem_relacao: 'Sem relação com o estudo',
};

const lista = (s) => String(s || '').split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);

function textoClinico(av) {
  return norm([
    av.patologia_repositorio, av.diagnostico_principal, av.cid10, av.diagnosticos_secundarios, av.cids_secundarios,
    av.comorbidades, av.queixa_principal,
  ].filter(Boolean).join(' ; '));
}

/**
 * @param {object} estudo  {titulo, diretorio, coordenador, email, whatsapp, patologias, cids, idadeMin, idadeMax, sexo, exclusao, ativo}
 * @param {object} av      registro plano da avaliação (campos do schema)
 * @param {Array}  segmentos transcrição rotulada (opcional) – usada para buscar critérios de exclusão
 */
export function avaliarElegibilidade(estudo, av, segmentos = []) {
  const motivos = [];
  const clin = textoClinico(av);
  const cids = lista(estudo.cids).map((c) => c.toUpperCase().replace(/\s/g, ''));
  const pats = lista(estudo.patologias).map(norm);
  const cidsPac = [av.cid10, ...lista(av.cids_secundarios)].filter(Boolean).map((c) => String(c).toUpperCase());

  const cidOk = cids.filter((c) => cidsPac.some((p) => p.startsWith(c)));
  const patOk = pats.filter((p) => p && clin.includes(p));
  if (!cidOk.length && !patOk.length) {
    return { status: 'sem_relacao', motivos: ['Patologia do paciente não corresponde às patologias-alvo do estudo.'] };
  }
  motivos.push(`Patologia compatível: ${[...cidOk.map((c) => 'CID ' + c), ...patOk].join(', ')}.`);

  let status = 'elegivel';
  const idade = av.idade === '' || av.idade == null ? null : Number(av.idade);
  const min = estudo.idadeMin === '' || estudo.idadeMin == null ? null : Number(estudo.idadeMin);
  const max = estudo.idadeMax === '' || estudo.idadeMax == null ? null : Number(estudo.idadeMax);
  if (min != null || max != null) {
    if (idade == null || !Number.isFinite(idade)) {
      status = 'verificar';
      motivos.push('Idade não informada – conferir faixa etária do estudo.');
    } else if ((min != null && idade < min) || (max != null && idade > max)) {
      return { status: 'inelegivel', motivos: [...motivos, `Idade ${idade} fora da faixa do estudo (${min ?? '–'} a ${max ?? '–'} anos).`] };
    } else motivos.push(`Idade ${idade} dentro da faixa.`);
  }

  if (estudo.sexo && estudo.sexo !== 'todos') {
    const alvo = estudo.sexo === 'F' ? 'Feminino' : 'Masculino';
    if (!av.sexo) { status = 'verificar'; motivos.push('Sexo não informado – conferir critério do estudo.'); }
    else if (av.sexo !== alvo) return { status: 'inelegivel', motivos: [...motivos, `Estudo restrito ao sexo ${alvo.toLowerCase()}.`] };
  }

  // Critérios de exclusão: procurados no formulário e na transcrição (respeitando negação).
  const exclusoes = lista(estudo.exclusao);
  if (exclusoes.length) {
    const dic = exclusoes.map((t, i) => ({ id: 'x' + i, label: t, re: new RegExp(`\\b${norm(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) }));
    const segsForm = [{ falante: 'fisio', texto: [av.diagnostico_principal, av.diagnosticos_secundarios, av.comorbidades, av.medicamentos, av.observacoes].filter(Boolean).join('. ') }];
    const segs = prepararSegmentos([...segsForm, ...(segmentos || [])]);
    const achados = buscarTermos(segs, dic);
    const afirm = achados.filter((a) => a.status === 'afirmado');
    const susp = achados.filter((a) => a.status === 'suspeita' || a.status === 'nao_confirmado');
    if (afirm.length) return { status: 'inelegivel', motivos: [...motivos, `Critério de exclusão presente: ${afirm.map((a) => a.label).join(', ')}.`] };
    if (susp.length) { status = 'verificar'; motivos.push(`Possível critério de exclusão (não confirmado): ${susp.map((a) => a.label).join(', ')}.`); }
    const neg = achados.filter((a) => a.status === 'negado');
    if (neg.length) motivos.push(`Critério de exclusão negado na avaliação: ${neg.map((a) => a.label).join(', ')}.`);
  }
  return { status, motivos };
}

export function avaliarEstudos(estudos, av, segmentos) {
  return (estudos || []).filter((e) => e.ativo !== false).map((e) => ({ estudo: e, ...avaliarElegibilidade(e, av, segmentos) }));
}

/** Decide quem recebe notificação. Por padrão: todos com patologia compatível (elegível, verificar e não elegível). */
export function deveNotificar(resultado, cfg = {}) {
  if (resultado.status === 'sem_relacao') return false;
  if (resultado.status === 'inelegivel' && cfg.notificarInelegiveis === false) return false;
  return true;
}

function iniciais(nome) {
  return String(nome || '').split(/\s+/).filter((p) => p && !/^(da|de|do|das|dos|e)$/i.test(p)).map((p) => p[0].toUpperCase() + '.').join('');
}

export function montarMensagem(resultado, av, cfg = {}) {
  const e = resultado.estudo;
  const ident = cfg.identificacaoNotificacao === 'iniciais'
    ? `${iniciais(av.paciente_nome)} (prontuário ${av.prontuario || 'não informado'})`
    : `${av.paciente_nome || 'Nome não informado'} (prontuário ${av.prontuario || 'não informado'})`;
  const instituicao = cfg.instituicao || 'Serviço de Fisioterapia';
  const quando = new Date(av.criado_em || Date.now()).toLocaleString('pt-BR');
  const assunto = `[Pesquisa integrada] ${STATUS[resultado.status]} – ${e.titulo}`;
  const linhas = [
    `${instituicao} – Aviso de pesquisa integrada`,
    '',
    `Estudo: ${e.titulo}${e.diretorio ? ` (diretório: ${e.diretorio})` : ''}`,
    `Coordenador(a): ${e.coordenador || '-'}`,
    '',
    `Paciente: ${ident}`,
    `Idade: ${av.idade || '-'} | Sexo: ${av.sexo || '-'}`,
    `Patologia: ${av.diagnostico_principal || '-'}${av.cid10 ? ` (CID ${av.cid10})` : ''}`,
    `Setor/leito: ${av.setor || '-'}${av.leito ? ' / ' + av.leito : ''}`,
    `Fisioterapeuta avaliador: ${av.fisioterapeuta || '-'}${av.crefito ? ` (CREFITO ${av.crefito})` : ''}`,
    `Data da avaliação: ${quando}`,
    '',
    `Resultado da pré-triagem: ${STATUS[resultado.status].toUpperCase()}`,
    ...resultado.motivos.map((m) => `• ${m}`),
    '',
    'Pré-triagem automática: a inclusão depende da confirmação dos critérios pelo pesquisador e do TCLE do estudo.',
  ];
  return { assunto, corpo: linhas.join('\n') };
}

/** Lista de e-mails válidos de um estudo (aceita vários, separados por vírgula ou ponto e vírgula). */
export function emailsDoEstudo(estudo) {
  return String(estudo?.email || '').split(/[,;\s]+/).map((x) => x.trim()).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
}

/** Rótulos das respostas que o pesquisador pode dar pelo e-mail. */
export const RESPOSTAS = {
  abordar: 'Vou abordar o paciente',
  incluido: 'Incluído no estudo',
  nao_incluido: 'Não incluído',
};

/**
 * Pacote estruturado enviado ao Apps Script, que monta o e-mail HTML com os botões
 * de resposta e registra o aviso na planilha (base do resumo diário "chegou ou não").
 */
export function montarNotificacao(resultado, av, cfg = {}, id) {
  const e = resultado.estudo;
  const { assunto, corpo } = montarMensagem(resultado, av, cfg);
  const paciente = cfg.identificacaoNotificacao === 'iniciais' ? iniciais(av.paciente_nome) : av.paciente_nome || 'Nome não informado';
  return {
    id,
    para: emailsDoEstudo(e).join(','),
    assunto,
    corpo,
    instituicao: cfg.instituicao || 'Serviço de Fisioterapia',
    estudo_id: e.id,
    estudo: e.titulo,
    diretorio: e.diretorio || '',
    coordenador: e.coordenador || '',
    status: STATUS[resultado.status],
    status_codigo: resultado.status,
    motivos: resultado.motivos,
    avaliacao_id: av.id,
    data_avaliacao: av.criado_em,
    paciente,
    prontuario: av.prontuario || '',
    idade: av.idade ?? '',
    sexo: av.sexo || '',
    patologia: av.diagnostico_principal || '',
    cid: av.cid10 || '',
    setor: [av.setor, av.leito].filter(Boolean).join(' / '),
    fisioterapeuta: [av.fisioterapeuta, av.crefito ? `CREFITO ${av.crefito}` : ''].filter(Boolean).join(' – '),
  };
}

/** Estudos no formato da aba "Estudos" da planilha (usada no resumo diário). */
export function estudosParaPlanilha(estudos) {
  return (estudos || []).map((e) => ({
    id: e.id,
    titulo: e.titulo,
    diretorio: e.diretorio || '',
    coordenador: e.coordenador || '',
    email: emailsDoEstudo(e).join(','),
    ativo: e.ativo !== false ? 'sim' : 'não',
    resumo: e.resumo || 'diario',
    patologias: e.patologias || '',
    cids: e.cids || '',
    idadeMin: e.idadeMin ?? '',
    idadeMax: e.idadeMax ?? '',
    sexo: e.sexo || 'todos',
    exclusao: e.exclusao || '',
    whatsapp: e.whatsapp || '',
    atualizado_em: e.atualizado_em || '',
  }));
}

/** Converte as linhas da aba "Estudos" da planilha de volta para o formato do app. */
export function estudosDaPlanilha(linhas) {
  return (linhas || []).filter((l) => l && l.id && l.titulo).map((l) => ({
    id: String(l.id),
    titulo: String(l.titulo),
    diretorio: String(l.diretorio || ''),
    coordenador: String(l.coordenador || ''),
    email: String(l.email || ''),
    whatsapp: String(l.whatsapp || ''),
    resumo: String(l.resumo || 'diario'),
    sexo: String(l.sexo || 'todos'),
    idadeMin: l.idadeMin === '' || l.idadeMin == null ? '' : String(l.idadeMin),
    idadeMax: l.idadeMax === '' || l.idadeMax == null ? '' : String(l.idadeMax),
    patologias: String(l.patologias || ''),
    cids: String(l.cids || ''),
    exclusao: String(l.exclusao || ''),
    ativo: String(l.ativo || 'sim') !== 'não',
    atualizado_em: String(l.atualizado_em || ''),
  }));
}

export function linkWhatsApp(numero, texto) {
  const d = String(numero || '').replace(/\D/g, '');
  if (!d) return '';
  const full = d.length <= 11 ? '55' + d : d;
  return `https://wa.me/${full}?text=${encodeURIComponent(texto)}`;
}

export function linkEmail(email, assunto, corpo) {
  const lista = emailsDoEstudo({ email });
  if (!lista.length) return '';
  return `mailto:${lista.join(',')}?subject=${encodeURIComponent(assunto)}&body=${encodeURIComponent(corpo)}`;
}
