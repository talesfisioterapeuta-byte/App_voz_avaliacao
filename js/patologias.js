// =============================================================================
// Repositório de patologias
// -----------------------------------------------------------------------------
// Cada patologia tem: nome, CID-10, área, sinônimos e um ROTEIRO DE ANAMNESE
// ESPECÍFICA (perguntas próprias da patologia), que se soma à ANAMNESE COMUM
// feita com todo paciente. Os pacientes avaliados ficam agrupados por patologia,
// formando um repositório com o perfil clínico de cada uma (Big Data por patologia).
// Os roteiros são editáveis pela equipe no app.
// =============================================================================
import { norm, prepararSegmentos, extrairItem } from './nlp.js';

export const AREAS = ['Neurofuncional', 'Respiratória', 'Cardiovascular', 'Traumato-ortopédica', 'Reumatológica', 'Oncológica', 'Outras'];

// Roteiro de perguntas da anamnese comum (aparece durante a gravação como lembrete).
export const ROTEIRO_COMUM = [
  { campo: 'paciente_nome', pergunta: 'Nome completo e número do prontuário' },
  { campo: 'idade', pergunta: 'Idade / data de nascimento' },
  { campo: 'queixa_principal', pergunta: 'O que trouxe o(a) senhor(a) aqui? (queixa principal)' },
  { campo: 'tempo_evolucao', pergunta: 'Desde quando? Como começou? (HDA)' },
  { campo: 'comorbidades', pergunta: 'Tem pressão alta, diabetes, problema no coração ou outra doença?' },
  { campo: 'medicamentos', pergunta: 'Quais remédios usa?' },
  { campo: 'cirurgias_previas', pergunta: 'Já fez alguma cirurgia?' },
  { campo: 'alergias', pergunta: 'Tem alergia a algum medicamento?' },
  { campo: 'comorbidades', pergunta: 'Fuma? Bebe? (hábitos)' },
  { campo: 'atividade_fisica', pergunta: 'Pratica atividade física?' },
  { campo: 'ocupacao', pergunta: 'Qual a sua profissão / trabalha?' },
  { campo: 'moradia', pergunta: 'Mora com quem? Tem escadas em casa?' },
  { campo: 'funcionalidade_previa', pergunta: 'Antes disso, como era o seu dia a dia? Andava sozinho(a)?' },
  { campo: 'dor_eva', pergunta: 'De 0 a 10, quanto está a sua dor? Onde dói?' },
  { campo: 'quedas', pergunta: 'Teve alguma queda recente?' },
  { campo: 'pa_sistolica', pergunta: 'Ditar sinais vitais: PA, FC, FR, SpO₂, temperatura' },
];

const p = (id, nome, cid, area, sinonimos, roteiro) => ({ id, nome, cid, area, sinonimos, roteiro, padrao: true, ativo: true });
const q = (id, pergunta, palavras, opcoes = '') => ({ id, pergunta, palavras, opcoes });
const SN = 'sim, não';

export const PATOLOGIAS_PADRAO = [
  p('avc', 'Acidente Vascular Cerebral (AVC)', 'I64', 'Neurofuncional', 'avc, ave, derrame, acidente vascular', [
    q('lado', 'Qual lado do corpo foi afetado?', 'lado, hemiparesia, hemiplegia, hemicorpo, dimidio', 'direito, esquerdo, bilateral'),
    q('tipo', 'O AVC foi isquêmico ou hemorrágico?', 'isquemico, hemorragico, tipo de avc', 'isquêmico, hemorrágico'),
    q('ictus', 'Quando aconteceu o AVC?', 'quando aconteceu, quando foi, data do, ictus'),
    q('fala', 'Ficou com dificuldade para falar?', 'falar, fala, afasia, disartria', SN),
    q('degl', 'Tem dificuldade para engolir?', 'engolir, deglut, disfagia, engasg', SN),
    q('espast', 'Há espasticidade? (Ashworth)', 'espasticidade, ashworth, espastic'),
    q('avc_prev', 'Já teve AVC antes?', 'avc antes, outro avc, primeiro avc, avc previo', SN),
  ]),
  p('parkinson', 'Doença de Parkinson', 'G20', 'Neurofuncional', 'parkinson', [
    q('tempo_dx', 'Há quanto tempo tem o diagnóstico?', 'diagnostico, descobriu'),
    q('tremor', 'Tem tremor?', 'tremor, treme', SN),
    q('freezing', 'Tem congelamento da marcha (travar ao andar)?', 'congela, trava, freezing, travar', SN),
    q('hoehn', 'Estágio de Hoehn e Yahr', 'hoehn, yahr, estagio'),
    q('levodopa', 'Horário da medicação (on/off)?', 'levodopa, prolopa, horario do remedio, efeito do remedio, on, off'),
  ]),
  p('lesao_medular', 'Lesão medular', 'T09.3', 'Neurofuncional', 'lesao medular, trauma raquimedular, paraplegia, tetraplegia, trm', [
    q('nivel', 'Nível neurológico da lesão', 'nivel, vertebra, cervical, toracica, lombar'),
    q('asia', 'Classificação ASIA', 'asia', 'A, B, C, D, E'),
    q('causa', 'Causa da lesão', 'causa, acidente, queda, mergulho, arma'),
    q('controle', 'Controle de esfíncteres', 'urina, bexiga, intestino, sonda, esfincter'),
  ]),
  p('tce', 'Traumatismo cranioencefálico (TCE)', 'S06.9', 'Neurofuncional', 'tce, traumatismo craniano, trauma craniano', [
    q('mecanismo', 'Como aconteceu o trauma?', 'como aconteceu, acidente, queda, agressao'),
    q('glasgow_adm', 'Glasgow na admissão', 'glasgow'),
    q('cognicao', 'Alteração de memória / comportamento?', 'memoria, esquece, comportamento, confus', SN),
  ]),
  p('dpoc', 'Doença Pulmonar Obstrutiva Crônica (DPOC)', 'J44.9', 'Respiratória', 'dpoc, enfisema, bronquite cronica', [
    q('dispneia', 'Falta de ar para quais atividades? (mMRC)', 'falta de ar, cansaco, dispneia, folego'),
    q('macos', 'Carga tabágica (maços-ano)', 'macos, cigarros por dia, carteira, anos fumando'),
    q('exacerb', 'Quantas crises/internações no último ano?', 'crise, internacao, internou, exacerba'),
    q('o2_dom', 'Usa oxigênio em casa?', 'oxigenio em casa, o2 domiciliar, oxigenio domiciliar, concentrador', SN),
    q('secrecao', 'Tem tosse com catarro?', 'catarro, secrecao, expectora', SN),
    q('bombinha', 'Usa bombinha? Qual?', 'bombinha, inalador, spray, aerolin, spiriva'),
  ]),
  p('pneumonia', 'Pneumonia', 'J18.9', 'Respiratória', 'pneumonia, pac', [
    q('dias_int', 'Há quantos dias está internado?', 'dias internad, internado ha, internou'),
    q('suporte', 'Precisou de oxigênio ou ventilação?', 'oxigenio, ventilacao, intubad, cateter, mascara'),
    q('febre', 'Ainda tem febre?', 'febre', SN),
    q('tosse', 'Tosse produtiva?', 'tosse, catarro, secrecao', SN),
  ]),
  p('covid', 'COVID-19 / pós-COVID', 'U07.1', 'Respiratória', 'covid, coronavirus, pos covid', [
    q('quando', 'Quando teve COVID?', 'quando teve, quando pegou, covid em'),
    q('internou', 'Precisou de UTI / intubação?', 'uti, intubad, ventilacao', SN),
    q('fadiga', 'Ficou com cansaço/fadiga persistente?', 'cansaco, fadiga, falta de ar', SN),
  ]),
  p('asma', 'Asma', 'J45.9', 'Respiratória', 'asma, asmatico, bronquite', [
    q('crises', 'Frequência das crises', 'crise, ataque'),
    q('gatilhos', 'O que desencadeia as crises?', 'desencadeia, piora com, poeira, frio, gatilho'),
    q('bombinha', 'Usa bombinha? Qual?', 'bombinha, inalador, spray, aerolin, budesonida'),
  ]),
  p('ic', 'Insuficiência cardíaca', 'I50.9', 'Cardiovascular', 'insuficiencia cardiaca, icc, coracao fraco, coracao grande', [
    q('nyha', 'Classe funcional NYHA', 'nyha, classe funcional', 'I, II, III, IV'),
    q('ortopneia', 'Dorme com travesseiros altos / acorda com falta de ar?', 'travesseiro, deitad, ortopneia, acorda com falta de ar', SN),
    q('edema', 'Tem inchaço nas pernas?', 'inchaco, incha, edema', SN),
    q('fe', 'Fração de ejeção', 'fracao de ejecao, fe de, ejecao'),
  ]),
  p('pos_cardiaca', 'Pós-operatório de cirurgia cardíaca', 'Z48.8', 'Cardiovascular', 'revascularizacao, ponte de safena, cirurgia cardiaca, troca valvar, troca de valvula', [
    q('cirurgia', 'Qual cirurgia e quando?', 'cirurgia, operou, revasculariza, troca'),
    q('vm', 'Tempo de ventilação mecânica / extubação', 'extubad, ventilacao mecanica, intubad, tubo'),
    q('drenos', 'Drenos?', 'dreno', SN),
    q('dor_inc', 'Dor na incisão / esterno?', 'incisao, esterno, corte', SN),
  ]),
  p('iam', 'Infarto agudo do miocárdio', 'I21.9', 'Cardiovascular', 'infarto, iam', [
    q('quando', 'Quando foi o infarto?', 'quando foi, quando teve, infartou'),
    q('cate', 'Fez cateterismo / angioplastia / stent?', 'cateterismo, angioplastia, stent', SN),
    q('angina', 'Ainda sente dor no peito ao esforço?', 'dor no peito, aperto no peito, angina', SN),
  ]),
  p('fx_femur', 'Fratura de fêmur / quadril', 'S72', 'Traumato-ortopédica', 'fratura de femur, fratura do femur, fratura de quadril, colo do femur, transtrocanteriana', [
    q('lado', 'Qual lado?', 'lado, perna, quadril', 'direito, esquerdo'),
    q('mecanismo', 'Como aconteceu? (mecanismo)', 'como aconteceu, como caiu, queda, tombo, escorreg'),
    q('cirurgia', 'Tipo de cirurgia / fixação', 'cirurgia, operou, haste, placa, protese, parafuso, dhs'),
    q('carga', 'Carga liberada pelo ortopedista', 'carga, apoiar, pisar', 'total, parcial, sem carga'),
    q('marcha_prev', 'Como andava antes da fratura?', 'antes da queda, antes da fratura, andava antes'),
  ]),
  p('artroplastia', 'Artroplastia (prótese de quadril/joelho)', 'Z96.6', 'Traumato-ortopédica', 'artroplastia, protese de quadril, protese de joelho, protese total', [
    q('articulacao', 'Qual articulação e lado?', 'protese, joelho, quadril, lado', 'joelho direito, joelho esquerdo, quadril direito, quadril esquerdo'),
    q('data_cir', 'Data da cirurgia', 'cirurgia foi, operou, operei, data da cirurgia'),
    q('carga', 'Carga liberada', 'carga, apoiar, pisar', 'total, parcial, sem carga'),
    q('precaucoes', 'Precauções de luxação orientadas?', 'luxacao, cruzar as pernas, precau', SN),
  ]),
  p('lombalgia', 'Lombalgia', 'M54.5', 'Traumato-ortopédica', 'lombalgia, dor lombar, dor nas costas, lumbago', [
    q('irradia', 'A dor irradia para a perna?', 'irradia, desce para a perna, ciatic, choque na perna', SN),
    q('piora', 'O que piora a dor?', 'piora, pior quando, piora com'),
    q('melhora', 'O que melhora a dor?', 'melhora, alivia'),
    q('alerta', 'Sinais de alerta (perda de peso, febre, alteração urinária)?', 'perda de peso, emagrec, febre, urina, bandeira'),
    q('trabalho', 'Relação com o trabalho / afastamento?', 'trabalho, afastad, servico'),
  ]),
  p('gonartrose', 'Osteoartrite de joelho (gonartrose)', 'M17.9', 'Traumato-ortopédica', 'gonartrose, artrose no joelho, artrose de joelho, osteoartrite de joelho', [
    q('lado', 'Qual joelho?', 'joelho, lado', 'direito, esquerdo, bilateral'),
    q('rigidez', 'Rigidez pela manhã?', 'rigidez, travad, de manha', SN),
    q('escadas', 'Dificuldade para subir escadas?', 'escada, degrau', SN),
    q('infiltra', 'Já fez infiltração?', 'infiltra', SN),
  ]),
  p('lca', 'Lesão do ligamento cruzado anterior (LCA)', 'S83.5', 'Traumato-ortopédica', 'lca, ligamento cruzado anterior', [
    q('lado', 'Qual joelho?', 'joelho, lado', 'direito, esquerdo'),
    q('mecanismo', 'Como lesionou?', 'como aconteceu, como machucou, torceu, entorse, futebol, jogando'),
    q('cirurgia', 'Fez reconstrução? Enxerto?', 'reconstru, enxerto, flexores, patelar, cirurgia'),
    q('instab', 'Sensação de falseio?', 'falseio, falseia, instab, joelho sai', SN),
  ]),
  p('manguito', 'Lesão do manguito rotador', 'M75.1', 'Traumato-ortopédica', 'manguito rotador, supraespinhal, ombro doloroso', [
    q('lado', 'Qual ombro?', 'ombro, lado', 'direito, esquerdo'),
    q('noturna', 'Dor à noite / para deitar sobre o ombro?', 'noite, dormir, deitar', SN),
    q('elevar', 'Consegue elevar o braço?', 'levantar o braco, elevar, erguer', SN),
    q('trauma', 'Teve trauma ou queda?', 'trauma, queda, caiu', SN),
  ]),
  p('fibromialgia', 'Fibromialgia', 'M79.7', 'Reumatológica', 'fibromialgia', [
    q('sono', 'Como está o sono?', 'sono, dorme, dormir, insonia'),
    q('fadiga', 'Sente fadiga ao longo do dia?', 'cansaco, fadiga', SN),
    q('humor', 'Ansiedade / depressão associadas?', 'ansiedade, depressao, triste', SN),
  ]),
  p('cancer', 'Neoplasia (oncologia)', 'C80.9', 'Oncológica', 'cancer, neoplasia, tumor', [
    q('local', 'Local do tumor primário', 'tumor, cancer de, cancer no, cancer na'),
    q('tratamento', 'Tratamento atual (quimio/radio/cirurgia)', 'quimio, radio, cirurgia, tratamento'),
    q('fadiga', 'Fadiga relacionada ao câncer?', 'cansaco, fadiga', SN),
    q('linfedema', 'Linfedema?', 'inchaco no braco, linfedema, incha o braco', SN),
  ]),
];

const lista = (s) => String(s || '').split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
const escRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Converte as palavras-chave de um item em expressão regular (início de palavra, sem acento). */
export function regexDoItem(item) {
  const kws = lista(item.palavras).map(norm).filter(Boolean);
  if (!kws.length) return null;
  return new RegExp(kws.map((k) => `\\b${escRe(k)}`).join('|'));
}

/** Extrai as respostas do roteiro específico da patologia a partir da transcrição. */
export function extrairRoteiro(segmentos, patologia) {
  if (!patologia?.roteiro?.length) return {};
  const segs = Array.isArray(segmentos) && segmentos[0]?.n != null ? segmentos : prepararSegmentos(segmentos);
  const out = {};
  for (const it of patologia.roteiro) {
    const re = regexDoItem(it);
    if (!re) continue;
    const r = extrairItem(segs, { re, opcoes: lista(it.opcoes) });
    if (r) out[it.id] = r;
  }
  return out;
}

/** Sugere a patologia do repositório a partir do diagnóstico extraído/digitado. */
export function sugerirPatologia(patologias, valores) {
  const ativas = (patologias || []).filter((x) => x.ativo !== false);
  const cid = String(valores.cid10 || '').toUpperCase();
  const diag = norm(valores.diagnostico_principal);
  if (cid) {
    const exato = ativas.find((x) => x.cid && x.cid.toUpperCase() === cid);
    if (exato) return exato;
  }
  if (diag) {
    const porNome = ativas.find((x) => norm(x.nome) === diag);
    if (porNome) return porNome;
    const porSin = ativas.find((x) => lista(x.sinonimos).some((sn) => new RegExp(`\\b${escRe(norm(sn))}\\b`).test(diag)));
    if (porSin) return porSin;
  }
  if (cid) {
    const prefixo = ativas.filter((x) => x.cid && cid.startsWith(x.cid.toUpperCase())).sort((a, b) => b.cid.length - a.cid.length)[0];
    if (prefixo) return prefixo;
  }
  return null;
}

/** Estudos de pesquisa vinculados a uma patologia (mesma patologia-alvo ou CID). */
export function estudosDaPatologia(estudos, pat) {
  const alvo = norm([pat.nome, pat.sinonimos].join(', '));
  const cid = String(pat.cid || '').toUpperCase();
  return (estudos || []).filter((e) =>
    lista(e.patologias).some((t) => t && alvo.includes(norm(t))) ||
    lista(e.cids).some((c) => c && cid.startsWith(c.toUpperCase().replace(/\s/g, ''))));
}

function contar(valores) {
  const c = {};
  for (const v of valores) for (const x of String(v || '').split(/;\s*/).map((t) => t.trim()).filter(Boolean)) c[x] = (c[x] || 0) + 1;
  return Object.entries(c).sort((a, b) => b[1] - a[1]);
}
const media = (xs) => { const n = xs.map(Number).filter((x) => Number.isFinite(x)); return n.length ? Math.round((n.reduce((a, b) => a + b, 0) / n.length) * 10) / 10 : null; };

/** Perfil agregado de um conjunto de avaliações (uma patologia ou o serviço todo). */
export function agregar(registros, patologia = null) {
  const v = registros.map((r) => r.valores || {});
  const idades = v.map((x) => x.idade).filter((x) => x !== '' && x != null).map(Number);
  const out = {
    n: registros.length,
    pacientes: new Set(v.map((x) => x.prontuario || x.paciente_nome)).size,
    idade: idades.length ? { media: media(idades), min: Math.min(...idades), max: Math.max(...idades) } : null,
    sexo: contar(v.map((x) => x.sexo)),
    comorbidades: contar(v.map((x) => x.comorbidades)),
    sintomas: contar(v.map((x) => x.sintomas)),
    medicamentos: contar(v.map((x) => x.medicamentos)),
    dispositivo: contar(v.map((x) => x.dispositivo_auxiliar)),
    eva: media(v.map((x) => x.dor_eva).filter((x) => x !== '' && x != null)),
    spo2: media(v.map((x) => x.spo2).filter((x) => x !== '' && x != null)),
    roteiro: {},
  };
  if (patologia) {
    for (const it of patologia.roteiro || []) {
      const resp = registros.map((r) => (r.roteiro || []).find((x) => x.id === it.id)?.valor).filter((x) => x !== '' && x != null);
      out.roteiro[it.id] = { pergunta: it.pergunta, respondidas: resp.length, categorico: !!it.opcoes, top: it.opcoes ? contar(resp) : resp.slice(-3).map((x) => [x, 1]) };
    }
  }
  return out;
}
