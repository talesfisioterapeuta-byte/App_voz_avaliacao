// =============================================================================
// FisioVoz – NLP clínico em português (baseado em regras) com GUARDRAILS
// -----------------------------------------------------------------------------
// Princípios (ver docs/GUARDRAILS.md):
//  1. Nada é inventado: um campo só é preenchido se houver evidência literal na
//     transcrição; cada valor guarda o trecho de origem, quem falou e o tempo.
//  2. Vozes do ambiente (não alinhadas na calibração) e alucinações típicas do
//     modelo de transcrição são EXCLUÍDAS antes da extração.
//  3. Negação ("nega diabetes", "não fumo"), suspeita ("suspeita de AVC") e
//     perguntas sem resposta são tratadas – pergunta do fisioterapeuta não vira
//     afirmação.
//  4. Valores fora da faixa fisiológica são rejeitados e sinalizados.
//  5. Valores divergentes geram alerta; o fisioterapeuta revisa e confirma tudo.
// Este módulo é puro (sem DOM) e roda no navegador e no Node (testes).
// =============================================================================

export const NLP_VERSAO = '1.1.0';

export const FALANTES = {
  fisio: 'Fisioterapeuta',
  paciente: 'Paciente',
  acompanhante: 'Acompanhante',
  nao_identificado: 'Não identificado',
  ambiente: 'Ambiente (excluído)',
};
const INCLUIDOS = new Set(['fisio', 'paciente', 'acompanhante', 'nao_identificado']);
const INFORMANTES = new Set(['paciente', 'acompanhante', 'nao_identificado']);

// ----------------------------------------------------------------------------- texto
export function semAcento(s) {
  return String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '');
}
export function norm(s) {
  return semAcento(String(s ?? '').toLowerCase())
    .replace(/[“”"«»]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const UNID = {
  zero: 0, um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7,
  oito: 8, nove: 9, dez: 10, onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14,
  quinze: 15, dezesseis: 16, dezessete: 17, dezoito: 18, dezenove: 19,
};
const DEZ = { vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90 };
const CENT = {
  cem: 100, cento: 100, duzentos: 200, duzentas: 200, trezentos: 300, trezentas: 300,
  quatrocentos: 400, quatrocentas: 400, quinhentos: 500, quinhentas: 500, seiscentos: 600,
  seiscentas: 600, setecentos: 700, setecentas: 700, oitocentos: 800, oitocentas: 800,
  novecentos: 900, novecentas: 900,
};
// "um/uma" isolados são artigos; só viram número depois destas palavras.
const ANTES_DE_UM = new Set(['nota', 'grau', 'nivel', 'eva', 'escala', 'numero', 'leito', 'borg']);

function valorPalavra(w) {
  if (w in UNID) return UNID[w];
  if (w in DEZ) return DEZ[w];
  if (w in CENT) return CENT[w];
  if (w === 'mil') return 'mil';
  return null;
}

/** Converte números por extenso em dígitos ("doze por oito" -> "12 por 8"). Espera texto já normalizado. */
export function numerosPorExtenso(texto) {
  const toks = texto.split(' ');
  const out = [];
  let i = 0;
  const parte = (t) => (t || '').match(/^([a-z]+)([^a-z]*)$/);
  while (i < toks.length) {
    const m = parte(toks[i]);
    let v = m ? valorPalavra(m[1]) : null;
    if (v != null && (m[1] === 'um' || m[1] === 'uma')) {
      const ant = (out[out.length - 1] || '').replace(/[^a-z]/g, '');
      const prox = parte(toks[i + 1]);
      if (!ANTES_DE_UM.has(ant) && !(prox && prox[1] === 'mil')) v = null;
    }
    if (v == null) { out.push(toks[i]); i++; continue; }
    let total = 0, atual = 0, j = i, pont = '';
    while (j < toks.length) {
      const mm = parte(toks[j]);
      if (!mm) break;
      const vv = valorPalavra(mm[1]);
      if (vv == null) break;
      if (vv === 'mil') { total += (atual || 1) * 1000; atual = 0; } else atual += vv;
      pont = mm[2];
      j++;
      if (pont) break;
      const n1 = toks[j];
      if (n1 === 'e') {
        const n2 = parte(toks[j + 1]);
        if (n2 && valorPalavra(n2[1]) != null && valorPalavra(n2[1]) !== 'mil') { j++; continue; }
        break;
      }
      const n1m = parte(n1);
      if (n1m && valorPalavra(n1m[1]) != null && (vv === 'mil' || n1m[1] === 'mil' || (typeof vv === 'number' && vv >= 100))) continue;
      break;
    }
    out.push(String(total + atual) + pont);
    i = j;
  }
  return out.join(' ')
    .replace(/(\d+) (?:virgula|ponto) (\d+)/g, '$1.$2')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/\bpor cento\b/g, '%');
}

// ----------------------------------------------------------------------------- guardrail: alucinações
const ALUCINACOES = [
  /legenda(s|do)? (pela|por|da) comunidade/, /amara\.org/, /obrigad[oa]s? por assistir/, /inscreva-?se/,
  /transcricao e legendas/, /legendas? (por|de) [a-z]+ [a-z]+$/, /\bwww\./, /\.com\b/,
  /^\W*(musica|aplausos|risos|silencio)\W*$/, /^\W*\[.*\]\W*$/, /ate a proxima/, /deixe seu like/,
];
export function ehAlucinacao(n) {
  const limpo = (n || '').replace(/[^a-z0-9]/g, '');
  if (limpo.length < 2) return true;
  if (ALUCINACOES.some((r) => r.test(n))) return true;
  const w = n.split(' ');
  if (w.length >= 8 && new Set(w).size / w.length < 0.3) return true; // repetição em laço
  return false;
}

// ----------------------------------------------------------------------------- preparo dos segmentos
export function prepararSegmentos(segmentos) {
  return (segmentos || []).map((s, i) => {
    const orig = String(s.texto ?? s.text ?? '').trim();
    const n = numerosPorExtenso(norm(orig));
    const falante = s.falante || 'nao_identificado';
    let motivo = '';
    if (!INCLUIDOS.has(falante)) motivo = 'voz não alinhada (ambiente)';
    else if (ehAlucinacao(n)) motivo = 'provável alucinação do transcritor / ruído';
    return { i, inicio: s.inicio ?? null, fim: s.fim ?? null, falante, orig, n, incluido: !motivo, motivo };
  });
}

// ----------------------------------------------------------------------------- negação / perguntas
const NEG = new Set(['nao', 'nega', 'negou', 'nego', 'negam', 'sem', 'nenhum', 'nenhuma', 'nunca', 'ausencia', 'jamais', 'nem']);
const QUEBRA = new Set(['tenho', 'tem', 'sou', 'uso', 'usa', 'tomo', 'toma', 'faco', 'faz', 'apresenta', 'possui', 'refere',
  'relata', 'so', 'apenas', 'somente', 'mas', 'porem', 'tive', 'teve', 'esta', 'estou', 'sinto', 'sente', 'tenha']);
const INCERTO = /\b(suspeita|hipotese|investiga\w*|descartar|possivel|provavel|talvez|acho que|parece)\b/;

function tokens(s) { return s.trim().split(/\s+/).map((t) => t.replace(/[^a-z]/g, '')).filter(Boolean); }

function avaliarTokens(toks) {
  let iNeg = -1, iQ = -1;
  toks.forEach((t, k) => { if (NEG.has(t)) iNeg = k; if (QUEBRA.has(t)) iQ = k; });
  if (iNeg > iQ) return 'negado';
  if (iQ >= 0) return 'afirmado';
  return null;
}

/** Status de um termo encontrado em texto normalizado na posição idx. */
export function statusLocal(textoN, idx) {
  const antes = textoN.slice(0, idx);
  const clausula = antes.split(/[.;!?]|\bmas\b|\bporem\b/).pop();
  if (INCERTO.test(clausula.split(/\s+/).slice(-7).join(' '))) return 'suspeita';
  const partes = clausula.split(',');
  const ultima = partes.pop();
  const tUlt = tokens(ultima).slice(-5);
  const r = avaliarTokens(tUlt);
  if (r) return r;
  if (tokens(ultima).length <= 3) {
    // listas: "nega diabetes, hipertensão e dislipidemia"
    for (let k = partes.length - 1; k >= 0; k--) {
      const tp = tokens(partes[k]);
      const rp = avaliarTokens(tp);
      if (rp) return rp;
      if (tp.length > 4) break;
    }
  }
  return 'afirmado';
}

export function ehPergunta(s) {
  // Pergunta nunca vira afirmação: precisa de resposta do paciente/acompanhante.
  if (/\?\s*$/.test(s.orig)) return true;
  return s.falante === 'fisio' && /^(e )?(o senhor|a senhora|voce|vc|tu)\b/.test(s.n);
}
export function proximaResposta(segs, k) {
  for (let j = k + 1; j < segs.length && j <= k + 3; j++) {
    const s = segs[j];
    if (!s.incluido) continue;
    if (s.falante === 'fisio') return null;
    if (INFORMANTES.has(s.falante)) return s;
  }
  return null;
}
function anterior(segs, k) {
  for (let j = k - 1; j >= 0 && j >= k - 3; j--) if (segs[j].incluido) return segs[j];
  return null;
}
export function polaridade(n) {
  if (/^(nao|nunca|nenhum|nenhuma|nada|negativo|nem|jamais)\b/.test(n)) return 'neg';
  if (/^(sim|tenho|tem|uso|tomo|isso|ja|positivo|claro|aham|uhum|exato|com certeza|faco|tive|sou|fumo|bebo|tomo)\b/.test(n)) return 'pos';
  return null;
}

// ----------------------------------------------------------------------------- dicionários clínicos
// re: regex aplicada ao texto normalizado (minúsculo, sem acento, números em dígitos).
export const DIAGNOSTICOS = [
  { id: 'avc', label: 'Acidente Vascular Cerebral (AVC)', cid: 'I64', re: /\bavc\b|\bave\b|acidente vascular (?:cerebral|encefalico)|derrame cerebral|\bderrame\b/ },
  { id: 'ait', label: 'Ataque Isquêmico Transitório (AIT)', cid: 'G45.9', re: /\bait\b|ataque isquemico transitorio/ },
  { id: 'dpoc', label: 'Doença Pulmonar Obstrutiva Crônica (DPOC)', cid: 'J44.9', re: /\bdpoc\b|doenca pulmonar obstrutiva|enfisema|bronquite cronica/ },
  { id: 'pneumonia', label: 'Pneumonia', cid: 'J18.9', re: /pneumonia|\bpac\b/ },
  { id: 'asma', label: 'Asma', cid: 'J45.9', re: /\basma\b|\basmatic[oa]\b|\bbronquite\b(?! cronica)/ },
  { id: 'covid', label: 'COVID-19', cid: 'U07.1', re: /\bcovid|coronavirus/ },
  { id: 'sdra', label: 'Síndrome do Desconforto Respiratório Agudo (SDRA)', cid: 'J80', re: /\bsdra\b|desconforto respiratorio agudo/ },
  { id: 'bronquiectasia', label: 'Bronquiectasia', cid: 'J47', re: /bronquiectasia/ },
  { id: 'fibrose_cistica', label: 'Fibrose cística', cid: 'E84.9', re: /fibrose cistica/ },
  { id: 'ic', label: 'Insuficiência cardíaca', cid: 'I50.9', re: /insuficiencia cardiaca|\bicc\b|coracao (?:grande|fraco)/ },
  { id: 'iam', label: 'Infarto agudo do miocárdio', cid: 'I21.9', re: /\binfart|\biam\b/ },
  { id: 'cirurgia_cardiaca', label: 'Pós-operatório de cirurgia cardíaca', cid: 'Z48.8', re: /revasculariza|ponte de safena|cirurgia cardiaca|troca valvar|troca de valvula/ },
  { id: 'sepse', label: 'Sepse', cid: 'A41.9', re: /\bsepse\b|septicemia|infeccao generalizada/ },
  { id: 'fx_femur', label: 'Fratura de fêmur', cid: 'S72.9', re: /fratur\w* (?:\w+ ){0,3}femur|femur fraturad/ },
  { id: 'fx_quadril', label: 'Fratura de quadril', cid: 'S72.0', re: /fratur\w* (?:\w+ ){0,3}(?:quadril|colo do femur)/ },
  { id: 'fx_punho', label: 'Fratura de punho/rádio distal', cid: 'S52.5', re: /fratur\w* (?:\w+ ){0,3}(?:punho|radio)/ },
  { id: 'fx_tornozelo', label: 'Fratura de tornozelo', cid: 'S82.8', re: /fratur\w* (?:\w+ ){0,3}tornozelo/ },
  { id: 'artroplastia', label: 'Artroplastia (prótese articular)', cid: 'Z96.6', re: /artroplastia|protese (?:de|do|no|total de) (?:quadril|joelho|ombro)/ },
  { id: 'lombalgia', label: 'Lombalgia', cid: 'M54.5', re: /lombalgia|dor lombar|dor (?:nas|na) (?:costas|lombar)|lumbago/ },
  { id: 'cervicalgia', label: 'Cervicalgia', cid: 'M54.2', re: /cervicalgia|dor (?:no|na) (?:pescoco|cervical)/ },
  { id: 'hernia_disco', label: 'Hérnia de disco', cid: 'M51.2', re: /hernia (?:de )?disc|hernia na coluna|protrusao discal/ },
  { id: 'gonartrose', label: 'Osteoartrite de joelho (gonartrose)', cid: 'M17.9', re: /gonartrose|(?:artrose|osteoartrite|osteoartrose) (?:\w+ ){0,2}joelho/ },
  { id: 'coxartrose', label: 'Osteoartrite de quadril (coxartrose)', cid: 'M16.9', re: /coxartrose|(?:artrose|osteoartrite|osteoartrose) (?:\w+ ){0,2}quadril/ },
  { id: 'artrose', label: 'Osteoartrite', cid: 'M19.9', re: /\bartrose\b|osteoartrite|osteoartrose/ },
  { id: 'lca', label: 'Lesão do ligamento cruzado anterior (LCA)', cid: 'S83.5', re: /\blca\b|ligamento cruzado anterior/ },
  { id: 'menisco', label: 'Lesão meniscal', cid: 'S83.2', re: /menisco/ },
  { id: 'manguito', label: 'Lesão do manguito rotador', cid: 'M75.1', re: /manguito rotador/ },
  { id: 'tendinopatia', label: 'Tendinopatia', cid: 'M77.9', re: /tendinite|tendinopatia|tendinose/ },
  { id: 'entorse_tornozelo', label: 'Entorse de tornozelo', cid: 'S93.4', re: /entorse (?:\w+ ){0,2}tornozelo|torci o tornozelo|torceu o tornozelo/ },
  { id: 'escoliose', label: 'Escoliose', cid: 'M41.9', re: /escoliose/ },
  { id: 'fibromialgia', label: 'Fibromialgia', cid: 'M79.7', re: /fibromialgia/ },
  { id: 'osteoporose', label: 'Osteoporose', cid: 'M81.9', re: /osteoporose/ },
  { id: 'parkinson', label: 'Doença de Parkinson', cid: 'G20', re: /parkinson/ },
  { id: 'em', label: 'Esclerose múltipla', cid: 'G35', re: /esclerose multipla/ },
  { id: 'ela', label: 'Esclerose lateral amiotrófica (ELA)', cid: 'G12.2', re: /esclerose lateral amiotrofica/ },
  { id: 'guillain', label: 'Síndrome de Guillain-Barré', cid: 'G61.0', re: /guillain|guilhan barre|guillan/ },
  { id: 'tce', label: 'Traumatismo cranioencefálico (TCE)', cid: 'S06.9', re: /\btce\b|traumatismo cranio ?-?encefalico|trauma craniano/ },
  { id: 'lesao_medular', label: 'Lesão medular', cid: 'T09.3', re: /lesao medular|trauma raquimedular|\btrm\b|paraplegi|tetraplegi/ },
  { id: 'paralisia_cerebral', label: 'Paralisia cerebral', cid: 'G80.9', re: /paralisia cerebral/ },
  { id: 'neuropatia', label: 'Polineuropatia', cid: 'G62.9', re: /neuropatia|polineuropatia/ },
  { id: 'amputacao', label: 'Amputação', cid: 'Z89.9', re: /amputa\w*/ },
  { id: 'cancer', label: 'Neoplasia', cid: 'C80.9', re: /\bcancer\b|neoplasia|\btumor\b/ },
  { id: 'linfedema', label: 'Linfedema', cid: 'I89.0', re: /linfedema/ },
  { id: 'incontinencia', label: 'Incontinência urinária', cid: 'N39.4', re: /incontinencia urinaria|perde urina|escapa (?:a )?urina/ },
  { id: 'fraqueza_uti', label: 'Fraqueza adquirida na UTI / imobilismo', cid: 'M62.5', re: /fraqueza adquirida|sindrome do imobilismo|imobilismo/ },
];

export const COMORBIDADES = [
  { id: 'has', label: 'Hipertensão arterial (HAS)', cid: 'I10', re: /hipertens\w*|pressao alta|\bhas\b/ },
  { id: 'dm', label: 'Diabetes mellitus', cid: 'E14.9', re: /diabet\w*|\bdm\b|acucar (?:alto|no sangue)/ },
  { id: 'dislipidemia', label: 'Dislipidemia', cid: 'E78.5', re: /dislipidemia|colesterol alto|triglicerides? alto/ },
  { id: 'obesidade', label: 'Obesidade', cid: 'E66.9', re: /obesidade|\bobes[oa]\b/ },
  { id: 'ex_tabagismo', label: 'Ex-tabagista', cid: 'Z87.8', re: /ex[- ]?tabagis\w*|ex[- ]?fumante|parei de fumar|parou de fumar|\bfumava\b/ },
  { id: 'tabagismo', label: 'Tabagismo', cid: 'F17.2', re: /(?<!ex[- ]?)tabagis\w*|(?<!ex[- ]?)\bfumante\b|\bfumo\b|\bfuma\b|\bcigarros?\b/ },
  { id: 'etilismo', label: 'Etilismo', cid: 'F10.2', re: /etilis\w*|bebida alcoolica|\bbebo\b|\bbebe\b(?! agua)|alcoolismo/ },
  { id: 'drc', label: 'Doença renal crônica', cid: 'N18.9', re: /insuficiencia renal|doenca renal|\birc\b|\bdrc\b|hemodialise|faz dialise/ },
  { id: 'hipotireoidismo', label: 'Hipotireoidismo', cid: 'E03.9', re: /hipotireoidismo|problema (?:de|na) tireoide/ },
  { id: 'depressao', label: 'Depressão / ansiedade', cid: 'F32.9', re: /depressao|ansiedade/ },
  { id: 'fa', label: 'Fibrilação atrial', cid: 'I48', re: /fibrilacao atrial|\bfa\b(?= cronica| paroxistica)|arritmia/ },
  { id: 'cardiopatia', label: 'Cardiopatia', cid: 'I51.9', re: /cardiopat\w*|problema (?:de|no) coracao/ },
];

export const SINTOMAS = [
  { id: 'dispneia', label: 'Dispneia', re: /falta de ar|dispneia|\bcansaco\b|canseira|\bfolego\b/ },
  { id: 'dor', label: 'Dor', re: /\bdor(?:es)?\b|\bdoi\b|\bdoendo\b/ },
  { id: 'tosse', label: 'Tosse', re: /\btosse\b|tossindo/ },
  { id: 'secrecao', label: 'Secreção / expectoração', re: /catarro|secrecao|expectora\w*/ },
  { id: 'tontura', label: 'Tontura', re: /tontura|vertigem|tonto|tonta/ },
  { id: 'parestesia', label: 'Parestesia / dormência', re: /dormencia|formigamento|parestesia|dormente/ },
  { id: 'edema', label: 'Edema', re: /inchaco|inchad[oa]|\bincha\b|edema/ },
  { id: 'fraqueza', label: 'Fraqueza', re: /fraqueza|perda de forca|\bfraco\b|\bfraca\b/ },
  { id: 'fadiga', label: 'Fadiga', re: /fadiga|\bexaust/ },
  { id: 'rigidez', label: 'Rigidez', re: /rigidez|travad[oa]|\bduro\b/ },
];

export const MEDICAMENTOS = [
  ['losartana'], ['enalapril'], ['captopril'], ['anlodipino'], ['hidroclorotiazida', 'hidroclorotiazida|\bhctz\b'],
  ['furosemida', 'furosemida|lasix'], ['espironolactona'], ['carvedilol'], ['atenolol'], ['propranolol'], ['metoprolol'],
  ['metformina', 'metformina|glifage'], ['glibenclamida'], ['gliclazida'], ['insulina'], ['sinvastatina'], ['atorvastatina'],
  ['rosuvastatina'], ['AAS', '\baas\b|aspirina|acido acetilsalicilico'], ['clopidogrel'], ['varfarina', 'varfarina|marevan'],
  ['rivaroxabana', 'rivaroxabana|xarelto'], ['apixabana', 'apixabana|eliquis'], ['enoxaparina', 'enoxaparina|clexane'],
  ['omeprazol'], ['pantoprazol'], ['levotiroxina', 'levotiroxina|puran|synthroid'], ['prednisona'], ['dexametasona'],
  ['salbutamol', 'salbutamol|aerolin'], ['formoterol'], ['budesonida'], ['tiotropio', 'tiotropio|spiriva'], ['fenoterol', 'fenoterol|berotec'],
  ['brometo de ipratropio', 'ipratropio|atrovent'], ['dipirona', 'dipirona|novalgina'], ['paracetamol', 'paracetamol|tylenol'],
  ['ibuprofeno'], ['diclofenaco', 'diclofenaco|cataflam|voltaren'], ['tramadol', 'tramadol|tramal'], ['codeina'], ['morfina'],
  ['ciclobenzaprina', 'ciclobenzaprina|miosan'], ['gabapentina'], ['pregabalina', 'pregabalina|lyrica'], ['amitriptilina'],
  ['fluoxetina'], ['sertralina'], ['escitalopram'], ['clonazepam', 'clonazepam|rivotril'], ['levodopa', 'levodopa|prolopa|sinemet'],
  ['amiodarona'], ['digoxina'], ['alendronato'],
].map(([label, src]) => ({ id: norm(label), label: label[0].toUpperCase() + label.slice(1), re: new RegExp(src || `\\b${label}\\b`) }));
MEDICAMENTOS.push({ id: 'anti_hipertensivo_ne', label: 'Anti-hipertensivo (não especificado)', re: /remedio (?:para|pra|de) (?:a )?pressao/ });
MEDICAMENTOS.push({ id: 'hipoglicemiante_ne', label: 'Medicamento para diabetes (não especificado)', re: /remedio (?:para|pra|de) (?:o )?(?:diabetes|acucar)/ });

// ----------------------------------------------------------------------------- busca de termos
const PRIORIDADE = { afirmado: 4, suspeita: 3, negado: 2, nao_confirmado: 1 };

/** Procura termos de um dicionário nos segmentos incluídos, tratando negação e perguntas. */
export function buscarTermos(segs, dicionario) {
  const achados = [];
  for (const ent of dicionario) {
    const ocorr = [];
    for (const s of segs) {
      if (!s.incluido) continue;
      const re = new RegExp(ent.re.source, 'g');
      let m;
      while ((m = re.exec(s.n))) {
        if (m[0].length === 0) { re.lastIndex++; continue; }
        let status, ev = [s];
        if (ehPergunta(s)) {
          // "Já caiu depois do AVC?" -> o AVC é contexto da pergunta, não o que foi perguntado
          if (/\b(?:depois|apos|antes|desde|por causa|em razao|alem)\s+(?:d[oa]s?|o|a)?\s*$/.test(s.n.slice(0, m.index))) continue;
          const r = proximaResposta(segs, s.i);
          const p = r ? polaridade(r.n) : null;
          status = p === 'pos' ? 'afirmado' : p === 'neg' ? 'negado' : 'nao_confirmado';
          if (r) ev = [s, r];
        } else {
          status = statusLocal(s.n, m.index);
        }
        ocorr.push({ status, ev, pos: s.i * 1e4 + m.index });
      }
    }
    if (!ocorr.length) continue;
    const statuses = new Set(ocorr.map((o) => o.status));
    const final = [...statuses].sort((a, b) => PRIORIDADE[b] - PRIORIDADE[a])[0];
    achados.push({
      ...ent,
      status: final,
      conflito: statuses.has('afirmado') && statuses.has('negado'),
      ocorrencias: ocorr,
      primeira: Math.min(...ocorr.map((o) => o.pos)),
    });
  }
  return achados.sort((a, b) => a.primeira - b.primeira);
}

// ----------------------------------------------------------------------------- utilidades de extração
function evid(seg) {
  return { texto: seg.orig, falante: seg.falante, inicio: seg.inicio };
}
function* matches(segs, re, filtro) {
  for (const s of segs) {
    if (!s.incluido) continue;
    if (filtro && !filtro(s)) continue;
    const r = new RegExp(re.source, 'g');
    let m;
    while ((m = r.exec(s.n))) {
      if (m[0].length === 0) { r.lastIndex++; continue; }
      yield [m, s];
    }
  }
}
const num = (x) => Number(String(x).replace(',', '.'));

class Coletor {
  constructor() { this.campos = {}; this.alertas = []; }
  alerta(nivel, msg) { if (!this.alertas.some((a) => a.msg === msg)) this.alertas.push({ nivel, msg }); }

  /** Consolida candidatos numéricos com checagem de plausibilidade e divergência. */
  numerico(key, rotulo, cands, min, max) {
    const ok = [];
    for (const c of cands) {
      if (!Number.isFinite(c.valor)) continue;
      if (c.valor < min || c.valor > max) {
        this.alerta('aviso', `${rotulo}: valor ${c.valor} rejeitado (fora da faixa plausível ${min}–${max}). Trecho: “${c.seg.orig}”`);
        continue;
      }
      ok.push(c);
    }
    if (!ok.length) return;
    const distintos = [...new Set(ok.map((c) => c.valor))];
    if (distintos.length > 1) {
      this.alerta('aviso', `${rotulo}: valores divergentes citados (${distintos.join(', ')}). Foi usado o primeiro; confirme.`);
    }
    const best = ok.find((c) => c.conf === 'alta') || ok[0];
    this.campos[key] = {
      valor: best.valor,
      confianca: distintos.length > 1 ? 'baixa' : best.conf,
      evidencias: ok.filter((c) => c.valor === best.valor).slice(0, 3).map((c) => evid(c.seg)),
    };
  }

  texto(key, valor, conf, segs) {
    if (valor == null || valor === '') return;
    const uniq = [...new Map(segs.map((s) => [s.i, s])).values()];
    this.campos[key] = { valor, confianca: conf, evidencias: uniq.slice(0, 4).map(evid) };
  }
}

const NOME_PARADA = new Set(['e', 'eu', 'tenho', 'sou', 'moro', 'to', 'tô', 'estou', 'aqui', 'né', 'ne', 'com', 'anos', 'mas', 'que',
  'senhor', 'senhora', 'doutor', 'doutora', 'tá', 'ta', 'sim', 'nao', 'não', 'isso', 'bom', 'dia', 'tarde', 'noite', 'obrigado', 'obrigada']);
const CONECTORES = new Set(['da', 'de', 'do', 'das', 'dos', 'e']);

function capturarNome(orig, desde) {
  const resto = orig.slice(desde).trim();
  const palavras = resto.split(/\s+/);
  const nome = [];
  for (const p of palavras) {
    const limpa = p.replace(/[.,;:!?…]+$/, '');
    const fim = limpa !== p;
    if (!/^[A-Za-zÀ-ÿ'-]+$/.test(limpa)) break;
    const lw = limpa.toLowerCase();
    if (NOME_PARADA.has(lw) && !CONECTORES.has(lw)) break;
    if (lw === 'e' && nome.length === 0) break;
    nome.push(limpa);
    if (fim || nome.length >= 7) break;
  }
  while (nome.length && CONECTORES.has(nome[nome.length - 1].toLowerCase())) nome.pop();
  if (!nome.length) return '';
  return nome.map((w) => (CONECTORES.has(w.toLowerCase()) ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase())).join(' ');
}

const MESES = { janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6, julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12 };


// ----------------------------------------------------------------------------- motor genérico de itens de anamnese
// Usado pela anamnese comum e pelo roteiro específico de cada patologia do repositório.
const radical = (t) => norm(t).replace(/[aeo]s?$/, '');
function acharOpcao(textoN, opcoes) {
  let melhor = null, pos = Infinity;
  for (const o of opcoes) {
    const r = radical(o);
    if (!r) continue;
    const m = new RegExp(`\\b${r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).exec(textoN);
    if (m && m.index < pos) { pos = m.index; melhor = o; }
  }
  return melhor;
}
function frases(orig) { return orig.split(/(?<=[.!?;])\s+/).filter(Boolean); }

/**
 * Responde a um item de anamnese a partir da conversa.
 * item: { re: RegExp (texto normalizado), opcoes?: string[], simNao?: bool, somenteInformante?: bool, negado?: string }
 * 1º procura pergunta do fisioterapeuta + resposta do paciente; 2º procura afirmação direta.
 */
export function extrairItem(segsPrep, item) {
  const incl = segsPrep.filter((s) => s.incluido);
  const re = new RegExp(item.re.source);
  const opcoes = item.opcoes || [];
  const simNao = item.simNao || (opcoes.length === 2 && opcoes.map(norm).join('|') === 'sim|nao');
  const resolver = (textoN, textoOrig, negado) => {
    if (simNao) return negado ? 'Não' : 'Sim';
    if (negado) return item.negado || 'Não';
    if (opcoes.length) return acharOpcao(textoN, opcoes);
    return textoOrig.length > 300 ? textoOrig.slice(0, 300) + '…' : textoOrig;
  };
  // 1) pergunta + resposta
  for (const s of incl) {
    if (!ehPergunta(s) || !re.test(s.n)) continue;
    const resp = [];
    for (let j = s.i + 1; j < segsPrep.length && resp.length < 2; j++) {
      const r = segsPrep[j];
      if (!r.incluido) continue;
      if (r.falante === 'fisio') break;
      resp.push(r);
    }
    if (!resp.length) continue;
    const n = resp.map((r) => r.n).join(' ');
    const o = resp.map((r) => r.orig).join(' ');
    const p = polaridade(resp[0].n);
    const curta = n.split(' ').length <= 4;
    let valor = resolver(n, o, p === 'neg' && (simNao || curta));
    if (valor == null && simNao && p) valor = p === 'pos' ? 'Sim' : 'Não';
    if (valor == null) continue;
    return { valor, confianca: 'media', evidencias: [s, ...resp].map(evid) };
  }
  // 2) afirmação direta
  for (const s of incl) {
    if (ehPergunta(s)) continue;
    if (item.somenteInformante && s.falante === 'fisio') continue;
    for (const f of frases(s.orig)) {
      const fn = numerosPorExtenso(norm(f));
      const m = re.exec(fn);
      if (!m) continue;
      const st = statusLocal(fn, m.index);
      if (st === 'suspeita') continue;
      const valor = resolver(fn, f, st === 'negado');
      if (valor == null) continue;
      return { valor, confianca: opcoes.length || simNao ? 'media' : 'baixa', evidencias: [evid(s)] };
    }
  }
  return null;
}

// ----------------------------------------------------------------------------- EXTRAÇÃO PRINCIPAL
/**
 * @param {Array<{falante:string, texto:string, inicio?:number, fim?:number}>} segmentos
 * @param {{dataReferencia?: Date}} opcoes
 */
export function extrair(segmentos, opcoes = {}) {
  const hoje = opcoes.dataReferencia || new Date();
  const segs = prepararSegmentos(segmentos);
  const C = new Coletor();
  const incl = segs.filter((s) => s.incluido);
  const excl = segs.filter((s) => !s.incluido);

  if (excl.length) C.alerta('info', `${excl.length} trecho(s) excluído(s) da extração (vozes do ambiente ou ruído/alucinação do transcritor).`);
  if (!incl.length) {
    C.alerta('erro', 'Nenhum trecho válido para extração.');
    return { campos: {}, alertas: C.alertas, segmentos: segs, termos: {}, versao: NLP_VERSAO };
  }
  if (segs.every((s) => s.falante === 'nao_identificado')) {
    C.alerta('aviso', 'Sem calibração de vozes: não foi possível separar fisioterapeuta, paciente e ambiente. Revise a transcrição com atenção.');
  }

  // ---------------- Nome do paciente (somente da fala do paciente/acompanhante, ou ditado explícito do fisioterapeuta)
  {
    const cands = [];
    for (const s of incl) {
      const gatPac = /(meu nome (?:completo )?(?:é|e)|me chamo|o nome dele (?:é|e)|o nome dela (?:é|e)|ele se chama|ela se chama)\s+/i;
      const gatFis = /(nome do paciente (?:é|e)|paciente se chama|paciente de nome|nome da paciente (?:é|e)|paciente chamad[oa])\s*:?\s+/i;
      const g = INFORMANTES.has(s.falante) ? s.orig.match(gatPac) : s.orig.match(gatFis);
      if (g) {
        const n = capturarNome(s.orig, g.index + g[0].length);
        if (n && n.split(' ').length >= 1) cands.push({ n, s, conf: n.split(' ').length >= 2 ? 'alta' : 'media' });
      }
      // pergunta/resposta: "Qual o seu nome completo?" -> "Maria da Silva."
      if (s.falante === 'fisio' && /(qual (?:e )?(?:o )?(?:seu|teu|o) nome|como (?:o senhor|a senhora|voce|vc) se chama|nome completo)/.test(s.n)) {
        const r = proximaResposta(segs, s.i);
        if (r) {
          const sem = r.orig.replace(/^(?:é|e|sou|sou a|sou o|meu nome é|me chamo|o meu nome é)\s+/i, '');
          const n = capturarNome(sem, 0);
          if (n && n.split(' ').length >= 2) cands.push({ n, s: r, conf: 'media' });
        }
      }
    }
    if (cands.length) {
      const best = cands.find((c) => c.conf === 'alta') || cands[0];
      C.texto('paciente_nome', best.n, best.conf, [best.s]);
      const outros = [...new Set(cands.map((c) => c.n))].filter((x) => x !== best.n);
      if (outros.length) C.alerta('aviso', `Nome do paciente: mais de um nome identificado (${[best.n, ...outros].join(' / ')}). Confirme.`);
    }
  }

  // ---------------- Prontuário / leito / setor
  {
    const c = [];
    for (const [m, s] of matches(incl, /\b(?:prontuario|registro|rgh|matricula|numero do hospital)\b\D{0,15}((?:\d[\s.-]?){4,14})/)) {
      c.push({ v: m[1].replace(/\D/g, ''), s });
    }
    if (c.length) C.texto('prontuario', c[0].v, 'alta', [c[0].s]);
    const l = [...matches(incl, /\bleito\s*(?:numero\s*|n\s*)?(\d{1,4}\s?[a-z]?)\b/)];
    if (l.length) C.texto('leito', l[0][0][1].replace(/\s/g, '').toUpperCase(), 'alta', [l[0][1]]);
  }

  // ---------------- Data de nascimento e idade
  {
    const dn = [];
    for (const [m, s] of matches(incl, /\b(?:nasci|nascimento|nascid[oa]|data de nasc\w*)\b\D{0,20}?(\d{1,2})\s*(?:\/|-|de)?\s*(\d{1,2}|[a-z]+)\s*(?:\/|-|de)?\s*(\d{4})\b/)) {
      const d = +m[1], mes = /^\d+$/.test(m[2]) ? +m[2] : MESES[m[2]], a = +m[3];
      if (d >= 1 && d <= 31 && mes >= 1 && mes <= 12 && a > 1900 && a <= hoje.getFullYear()) dn.push({ d, mes, a, s });
    }
    if (dn.length) {
      const x = dn[0];
      C.texto('data_nascimento', `${String(x.d).padStart(2, '0')}/${String(x.mes).padStart(2, '0')}/${x.a}`, 'alta', [x.s]);
    }
    const cands = [];
    for (const [m, s] of matches(incl, /\b(?:tenho|idade(?: de)?|paciente de|com|completei|completo|fiz)\s+(\d{1,3})\s+anos\b(?!\s+(?:que|de (?:evolucao|dor|sintoma|historia|doenca|diagnostico|tratamento)|atras))/)) {
      cands.push({ valor: +m[1], seg: s, conf: 'alta' });
    }
    for (const [m, s] of matches(incl, /\b(\d{1,3})\s+anos de idade\b/)) cands.push({ valor: +m[1], seg: s, conf: 'alta' });
    for (const [m, s] of matches(incl, /\bidade\b\s*:?\s*(\d{1,3})\b/)) cands.push({ valor: +m[1], seg: s, conf: 'alta' });
    // pergunta "quantos anos o senhor tem?" -> resposta com número
    for (const s of incl) {
      if (s.falante === 'fisio' && /quantos anos|qual (?:a )?(?:sua )?idade/.test(s.n)) {
        const r = proximaResposta(segs, s.i);
        const mm = r && r.n.match(/^\D{0,15}\b(\d{1,3})\b(?:\s+anos)?/);
        if (mm) cands.push({ valor: +mm[1], seg: r, conf: 'media' });
      }
    }
    if (!cands.length && dn.length) {
      const x = dn[0];
      let idade = hoje.getFullYear() - x.a;
      if (hoje.getMonth() + 1 < x.mes || (hoje.getMonth() + 1 === x.mes && hoje.getDate() < x.d)) idade--;
      cands.push({ valor: idade, seg: x.s, conf: 'alta' });
    }
    C.numerico('idade', 'Idade', cands, 0, 120);
  }

  // ---------------- Tipo de avaliação (dito pelo fisioterapeuta)
  for (const [, s] of matches(incl, /\b(reavaliacao|reavaliando|avaliacao de alta|alta (?:fisioterapeutica|da fisioterapia|hospitalar)|(?:recebe|recebendo|tera|vai ter) alta)\b/, (x) => x.falante !== 'paciente' && x.falante !== 'acompanhante')) {
    C.texto('tipo_avaliacao', /reavali/.test(s.n) ? 'Reavaliação' : 'Alta', 'media', [s]);
    break;
  }

  // ---------------- Sexo (somente declaração explícita – não inferimos pelo nome ou tratamento)
  {
    for (const [m, s] of matches(incl, /\b(?:sexo|genero)\s*:?\s*(masculino|feminino)\b|\bpaciente\s+(?:do sexo\s+)?(masculino|feminina|feminino)\b/)) {
      const v = (m[1] || m[2]).startsWith('fem') ? 'Feminino' : 'Masculino';
      C.texto('sexo', v, 'alta', [s]);
      break;
    }
  }

  // ---------------- Diagnósticos (somente afirmados; suspeitas viram alerta)
  const diags = buscarTermos(segs, DIAGNOSTICOS);
  {
    // remove genéricos quando há específico (ex.: artrose quando há gonartrose)
    const ids = new Set(diags.filter((d) => d.status === 'afirmado').map((d) => d.id));
    const redund = { artrose: ['gonartrose', 'coxartrose'], fx_femur: ['fx_quadril'], asma: ['dpoc'] };
    const afirm = diags.filter((d) => d.status === 'afirmado' && !(redund[d.id] || []).some((x) => ids.has(x)));
    // principal: citado junto a "diagnóstico", "internado por", "encaminhado" etc.
    const GAT = /diagnostic|internad|internou|internacao|\bhd\b|hipotese diagnostica|veio (?:por|com)|encaminhad|motivo|operou|cirurgia de|teve (?:um|uma)/;
    const temGatilho = (d) => d.ocorrencias.some((o) => o.status === 'afirmado' && o.ev.some((e) => {
      if (GAT.test(e.n)) return true;
      const ant = anterior(segs, e.i);
      return ant && ant.falante === 'fisio' && GAT.test(ant.n);
    }));
    let principal = afirm.find(temGatilho);
    if (!principal) principal = afirm[0];
    if (principal) {
      const evs = principal.ocorrencias.filter((o) => o.status === 'afirmado').flatMap((o) => o.ev);
      const conf = temGatilho(principal) ? 'alta' : 'media';
      C.texto('diagnostico_principal', principal.label, conf, evs);
      C.texto('cid10', principal.cid, conf, evs);
      const sec = afirm.filter((d) => d !== principal);
      if (sec.length) {
        const evs2 = sec.flatMap((d) => d.ocorrencias.flatMap((o) => o.ev));
        C.texto('diagnosticos_secundarios', sec.map((d) => d.label).join('; '), 'media', evs2);
        C.texto('cids_secundarios', sec.map((d) => d.cid).join('; '), 'media', evs2);
      }
    }
    for (const d of diags) {
      if (d.status === 'suspeita') C.alerta('aviso', `“${d.label}” citado como suspeita/hipótese – não registrado como diagnóstico. Confirme se aplicável.`);
      if (d.status === 'nao_confirmado') C.alerta('info', `“${d.label}” apenas perguntado, sem resposta clara – não registrado.`);
      if (d.conflito) C.alerta('aviso', `“${d.label}”: falas contraditórias (afirmado e negado). Verifique.`);
    }
  }

  // ---------------- Comorbidades
  const comorb = buscarTermos(segs, COMORBIDADES);
  {
    const ex = comorb.find((c) => c.id === 'ex_tabagismo' && c.status === 'afirmado');
    const lista = comorb.filter((c) => !(ex && c.id === 'tabagismo'));
    const af = lista.filter((c) => c.status === 'afirmado');
    const ng = lista.filter((c) => c.status === 'negado');
    if (af.length) C.texto('comorbidades', af.map((c) => c.label).join('; '), 'media', af.flatMap((c) => c.ocorrencias.flatMap((o) => o.ev)));
    if (ng.length) C.texto('comorbidades_negadas', ng.map((c) => c.label).join('; '), 'media', ng.flatMap((c) => c.ocorrencias.flatMap((o) => o.ev)));
    for (const c of lista) {
      if (c.conflito) C.alerta('aviso', `Comorbidade “${c.label}”: falas contraditórias. Verifique.`);
      if (c.status === 'nao_confirmado') C.alerta('info', `“${c.label}” apenas perguntado, sem resposta clara – não registrado.`);
    }
  }

  // ---------------- Medicamentos
  {
    const meds = buscarTermos(segs, MEDICAMENTOS).filter((m) => m.status === 'afirmado');
    if (meds.length) C.texto('medicamentos', meds.map((m) => m.label).join('; '), 'media', meds.flatMap((m) => m.ocorrencias.flatMap((o) => o.ev)));
  }

  // ---------------- Sintomas
  {
    const sint = buscarTermos(segs, SINTOMAS);
    const af = sint.filter((s) => s.status === 'afirmado');
    const ng = sint.filter((s) => s.status === 'negado');
    if (af.length) C.texto('sintomas', af.map((s) => s.label).join('; '), 'media', af.flatMap((s) => s.ocorrencias.flatMap((o) => o.ev)));
    if (ng.length) C.texto('sintomas_negados', ng.map((s) => s.label).join('; '), 'media', ng.flatMap((s) => s.ocorrencias.flatMap((o) => o.ev)));
  }

  // ---------------- Queixa principal e HDA
  {
    const P = /(o que (?:te |lhe |o |a )?(?:trouxe|traz)|qual (?:e )?(?:a )?(?:sua )?(?:queixa|principal queixa)|o que (?:o senhor |a senhora |voce )?(?:esta|ta) sentindo|o que aconteceu|motivo da (?:consulta|internacao|avaliacao|vinda)|como posso (?:te )?ajudar|por que (?:o senhor |a senhora |voce )?(?:veio|esta aqui)|o que (?:esta|ta) incomodando)/;
    let feito = false;
    for (const s of incl) {
      if (s.falante !== 'fisio' || !P.test(s.n)) continue;
      const resp = [];
      for (let j = s.i + 1; j < segs.length && resp.length < 3; j++) {
        if (!segs[j].incluido) continue;
        if (segs[j].falante === 'fisio') break;
        resp.push(segs[j]);
      }
      if (resp.length) {
        C.texto('queixa_principal', resp.map((r) => r.orig).join(' ').slice(0, 400), 'media', [s, ...resp]);
        feito = true;
        break;
      }
    }
    if (!feito) {
      for (const [m, s] of matches(incl, /queixa principal\s*(?:de|e|:)?\s*(.+)$/)) {
        const idx = s.orig.toLowerCase().indexOf('queixa principal');
        const txt = s.orig.slice(idx + 'queixa principal'.length).replace(/^\s*(?:de|é|e|:)\s*/i, '').trim();
        if (txt) { C.texto('queixa_principal', txt, 'alta', [s]); feito = true; break; }
      }
    }
    if (!feito) {
      const s = incl.find((x) => INFORMANTES.has(x.falante) && x.falante !== 'nao_identificado' && /\bdor\b|falta de ar|nao consigo|dificuldade|fraqueza|cansaco/.test(x.n));
      if (s) C.texto('queixa_principal', s.orig, 'baixa', [s]);
    }
    const relato = incl.filter((s) => s.falante === 'paciente' || s.falante === 'acompanhante');
    if (relato.length) {
      const txt = relato.map((s) => s.orig).join(' ');
      C.texto('hda', txt.length > 1200 ? txt.slice(0, 1200) + '…' : txt, 'baixa', relato.slice(0, 4));
    }
  }


  // ---------------- Anamnese comum: hábitos, ocupação, moradia, cirurgias, alergias, funcionalidade prévia
  {
    const ITENS = {
      ocupacao: { re: /\b(?:profissao|ocupacao|trabalh(?:o|ava|a) (?:como|de|na|no|em|com)|aposentad[oa]|do lar|desempregad[oa]|afastad[oa] do trabalho)\b/, somenteInformante: false },
      moradia: { re: /\b(?:moro|mora (?:com|sozinh|em|numa|num)|resido|reside|escadas?|degraus|sobrado|casa terrea|apartamento|elevador)\b/ },
      atividade_fisica: { re: /\b(?:atividade fisica|academia|sedentari[oa]|pratic(?:o|a|ava) (?:esporte|exercicio|atividade|caminhada|natacao|musculacao)|fa(?:co|z|zia) (?:caminhada|exercicio|academia|hidroginastica|pilates)|caminho todos|caminho diariamente)\b/, somenteInformante: false, negado: 'Não pratica' },
      cirurgias_previas: { re: /\b(?:operei|operou|operad[oa]|cirurgias?(?! cardiaca de hoje))\b/, negado: 'Nega cirurgias prévias' },
      alergias: { re: /\balergi\w*\b/, negado: 'Nega alergias' },
      funcionalidade_previa: { re: /\b(?:antes (?:do|da|de)\b[^.?!]{0,40}\b(?:andava|caminhava|fazia|trabalhava|conseguia|era)|era independente|independente para|fazia tudo sozinh[oa]|andava sozinh[oa])/ },
    };
    for (const [key, item] of Object.entries(ITENS)) {
      const r = extrairItem(segs, item);
      if (!r) continue;
      let valor = r.valor;
      if (key === 'atividade_fisica' && /sedentari/.test(norm(valor))) valor = 'Sedentário(a)';
      if (key === 'ocupacao') {
        const vn = norm(valor);
        if (/aposentad/.test(vn) && vn.split(' ').length > 6) valor = 'Aposentado(a) – ' + valor;
      }
      C.campos[key] = { valor, confianca: r.confianca, evidencias: r.evidencias };
    }
  }

  // ---------------- Tempo de evolução
  {
    for (const [m, s] of matches(incl, /\b(?:ha|faz|desde ha|tem uns?|tem umas?|comecou ha|comecou faz)\s+(?:uns?\s+|umas?\s+|cerca de\s+|mais de\s+|quase\s+)?(\d+|um|uma|dois|duas)\s+(dias?|semanas?|mes(?:es)?|anos?)\b/)) {
      const q = /^\d+$/.test(m[1]) ? m[1] : m[1].startsWith('u') ? '1' : '2';
      C.texto('tempo_evolucao', `${q} ${m[2]}`, 'media', [s]);
      break;
    }
  }

  // ---------------- Dor (EVA e local)
  {
    const cands = [];
    const limpa = (n) => n.replace(/\b(?:de )?0 (?:a|ate) 10\b/g, ' ').replace(/\b(?:de )?1 (?:a|ate) 10\b/g, ' ');
    for (const s of incl) {
      const n = limpa(s.n);
      const pads = [
        /\b(?:eva|escala visual analogica|escala de dor)\b\D{0,20}?(\d{1,2})\b/g,
        /\bdor\b[^.?!]{0,30}?\b(?:nota|nivel|grau|intensidade)\s*(?:de\s*|e\s*)?(\d{1,2})\b/g,
        /\bdor\b\s*(?:e\s*|esta\s*|ta\s*)?(\d{1,2})\s*(?:de 10|\/10|em 10)\b/g,
        /\b(?:nota|nivel)\s*(\d{1,2})\b[^.?!]{0,20}\bdor\b/g,
      ];
      for (const re of pads) { let m; while ((m = re.exec(n))) cands.push({ valor: +m[1], seg: s, conf: 'alta' }); }
      if (s.falante === 'fisio' && /0 (?:a|ate) 10/.test(s.n) && /\bdor\b|nota|nivel/.test(s.n)) {
        const r = proximaResposta(segs, s.i);
        const mm = r && r.n.match(/\b(\d{1,2})\b/);
        if (mm) cands.push({ valor: +mm[1], seg: r, conf: 'media' });
      }
    }
    C.numerico('dor_eva', 'Dor (EVA)', cands, 0, 10);

    const partes = 'joelho|ombro|quadril|coluna|lombar|costas|pescoco|cervical|tornozelo|pe|mao|punho|cotovelo|braco|perna|cabeca|peito|torax|abdome|barriga|calcanhar|coxa|panturrilha|nuca|virilha';
    const locais = [], evs = [];
    for (const [m, s] of matches(incl, new RegExp(`\\b(?:dor|doi|doendo|dores)\\b[^.?!]{0,20}?\\b(?:no|na|nos|nas|em|do|da)\\s+(?:meu |minha |meus |minhas |seu |sua )?(${partes})s?\\b(?:\\s+(direit[oa]s?|esquerd[oa]s?))?`))) {
      const st = statusLocal(s.n, m.index);
      if (st === 'negado') continue;
      const l = m[1] + (m[2] ? ' ' + m[2] : '');
      if (!locais.includes(l)) { locais.push(l); evs.push(s); }
    }
    if (locais.length) C.texto('dor_local', locais.join('; '), 'media', evs);
  }

  // ---------------- Quedas
  {
    const q = buscarTermos(segs, [{ id: 'quedas', label: 'quedas', re: /\b(?:caiu|cai|caio)\b(?! (?:a|na) (?:pressao|saturacao|sat))|\bquedas?\b(?! (?:de|da|na) (?:pressao|saturacao|sat|cabelo|pa|spo2))|\btombo\b/ }])[0];
    if (q) {
      const evs = q.ocorrencias.flatMap((o) => o.ev);
      if (q.status === 'afirmado') {
        const nq = [...matches(incl, /\b(\d{1,2})\s+(?:quedas|vezes)\b/)][0];
        C.texto('quedas', nq ? `Sim – ${nq[0][1]} queda(s) citada(s)` : 'Sim (relatada)', 'media', evs);
      } else if (q.status === 'negado') C.texto('quedas', 'Nega quedas', 'media', evs);
    }
  }

  // ---------------- Sinais vitais
  {
    const pa = [];
    const addPA = (m, s, conf) => {
      let sis = +m[1], dia = +m[2];
      if (sis <= 30 && dia <= 20) { sis *= 10; dia *= 10; } // "12 por 8"
      pa.push({ sis, dia, s, conf });
    };
    for (const [m, s] of matches(incl, /\b(?:pa|pressao(?: arterial)?|pressao esta|pressao ta)\b\D{0,20}?(\d{2,3})\s*(?:x|por|\/|sobre|com)\s*(\d{1,3})\b/)) addPA(m, s, 'alta');
    if (!pa.length) for (const [m, s] of matches(incl, /\b(\d{2,3})\s*(?:x|por|\/)\s*(\d{2,3})\b(?!\s*(?:anos|dias|metros|graus))/)) {
      if (+m[1] >= 70 && +m[1] <= 260 && +m[2] >= 30 && +m[2] < +m[1]) addPA(m, s, 'baixa');
    }
    C.numerico('pa_sistolica', 'PA sistólica', pa.map((p) => ({ valor: p.sis, seg: p.s, conf: p.conf })), 50, 260);
    C.numerico('pa_diastolica', 'PA diastólica', pa.map((p) => ({ valor: p.dia, seg: p.s, conf: p.conf })), 20, 160);
    if (C.campos.pa_sistolica && C.campos.pa_diastolica && C.campos.pa_diastolica.valor >= C.campos.pa_sistolica.valor) {
      C.alerta('erro', 'PA: diastólica ≥ sistólica – valores descartados.');
      delete C.campos.pa_sistolica; delete C.campos.pa_diastolica;
    }

    const col = (re, conf = 'alta', g = 1) => [...matches(incl, re)].map(([m, s]) => ({ valor: num(m[g]), seg: s, conf }));
    C.numerico('fc', 'FC', [
      ...col(/\b(?:fc|frequencia cardiaca|batimentos?(?: cardiacos)?|pulso)\b\D{0,20}?(\d{2,3})\b/),
      ...col(/\b(\d{2,3})\s*(?:bpm|batimentos)\b/),
    ], 20, 250);
    C.numerico('fr', 'FR', [
      ...col(/\b(?:fr|frequencia respiratoria)\b\D{0,20}?(\d{1,2})\b/),
      ...col(/\b(\d{1,2})\s*(?:irpm|rpm|incursoes)\b/),
    ], 4, 70);
    C.numerico('spo2', 'SpO₂', [
      ...col(/\b(?:sat|saturacao|saturando|satura|spo2|sp o2|oximetria)\b\D{0,20}?(\d{2,3})\b/),
      ...col(/\b(\d{2,3})\s*%\s*(?:de saturacao|em ar ambiente|de oxigenio)/),
    ], 50, 100);
    C.numerico('temperatura', 'Temperatura', col(/\b(?:temperatura|temp|tax|febre de)\b\D{0,15}?(\d{2}(?:\.\d)?)\b/), 30, 43);

    const peso = [...col(/\b(?:peso|pesa|peso de|pesando|peso atual)\b\D{0,12}?(\d{2,3}(?:\.\d)?)\b/), ...col(/\b(\d{2,3}(?:\.\d)?)\s*(?:kg|quilos?|kilos?)\b/, 'media')];
    C.numerico('peso', 'Peso', peso, 1, 350);
    const alt = [];
    for (const [m, s] of matches(incl, /\b(?:altura|mede|medindo|mede uns?)\b\D{0,12}?(\d|um)\s*(?:metros?|m)?\s*(?:e\s*)?(\d{2})\b/)) alt.push({ valor: num(`${m[1] === 'um' ? 1 : m[1]}.${m[2]}`), seg: s, conf: 'alta' });
    for (const [m, s] of matches(incl, /\b(\d)\.(\d{2})\s*(?:m\b|metros?|de altura)/)) alt.push({ valor: num(`${m[1]}.${m[2]}`), seg: s, conf: 'alta' });
    for (const [m, s] of matches(incl, /\b(\d{3})\s*(?:cm|centimetros)\b/)) alt.push({ valor: +m[1] / 100, seg: s, conf: 'media' });
    C.numerico('altura', 'Altura', alt, 0.4, 2.3);
    if (C.campos.peso && C.campos.altura) {
      const imc = Math.round((C.campos.peso.valor / C.campos.altura.valor ** 2) * 10) / 10;
      if (imc >= 8 && imc <= 90) C.campos.imc = { valor: imc, confianca: 'calculado', evidencias: [] };
    }
  }

  // ---------------- Oxigenoterapia / suporte ventilatório
  {
    const SUP = [
      { id: 'vm', label: 'Ventilação mecânica invasiva', re: /ventilacao mecanica(?! nao)|\bintubad[oa]\b|\bvmi\b/ },
      { id: 'vni', label: 'Ventilação não invasiva (VNI)', re: /\bvni\b|ventilacao nao invasiva|\bbipap\b|\bcpap\b/ },
      { id: 'tqt', label: 'Traqueostomia', re: /traqueostomi\w*|\btqt\b/ },
      { id: 'afcn', label: 'Cânula nasal de alto fluxo', re: /alto fluxo/ },
      { id: 'cn', label: 'Cateter nasal de O₂', re: /cateter (?:nasal|de o2|de oxigenio)|oculos nasal/ },
      { id: 'mascara', label: 'Máscara de O₂', re: /mascara (?:de venturi|de o2|de oxigenio|nao reinalante|com reservatorio)|venturi/ },
      { id: 'o2', label: 'Oxigenoterapia', re: /\boxigenio\b|\bo2\b(?! sat)/ },
      { id: 'aa', label: 'Ar ambiente', re: /ar ambiente/ },
    ];
    const t = buscarTermos(segs, SUP).filter((x) => x.status === 'afirmado');
    const espec = t.filter((x) => x.id !== 'o2');
    const usar = espec.length ? espec : t;
    if (usar.length) {
      let v = usar.map((x) => x.label).join('; ');
      const l = [...matches(incl, /\b(\d{1,2}(?:\.\d)?)\s*(?:litros?|l)\s*(?:por minuto|\/min|min)?\b/)][0];
      if (l && !/ar ambiente/.test(v)) v += ` – ${l[0][1]} L/min`;
      C.texto('oxigenoterapia', v, 'media', usar.flatMap((x) => x.ocorrencias.flatMap((o) => o.ev)));
    }
  }

  // ---------------- Marcha / dispositivo auxiliar
  {
    const D = [
      { id: 'cadeira', label: 'Cadeira de rodas', re: /cadeira de rodas/ },
      { id: 'andador', label: 'Andador', re: /andador/ },
      { id: 'muleta', label: 'Muleta(s)', re: /muletas?/ },
      { id: 'bengala', label: 'Bengala', re: /bengala/ },
      { id: 'restrito', label: 'Restrito ao leito', re: /restrit[oa] ao leito|acamad[oa]/ },
    ];
    const t = buscarTermos(segs, D).filter((x) => x.status === 'afirmado');
    const indep = [...matches(incl, /\b(?:deambula|anda|caminha)\s+(?:sem (?:auxilio|ajuda|apoio|dispositivo)|sozinh[oa]|independente)/)];
    if (t.length) C.texto('dispositivo_auxiliar', t.map((x) => x.label).join('; '), 'media', t.flatMap((x) => x.ocorrencias.flatMap((o) => o.ev)));
    else if (indep.length) C.texto('dispositivo_auxiliar', 'Deambula sem dispositivo auxiliar', 'media', [indep[0][1]]);
  }

  // ---------------- Força muscular e ADM
  {
    const forca = [], evF = [];
    for (const s of incl) {
      if (!/\b(?:forca|mrc)\b/.test(s.n)) continue;
      const re = /\bgrau\s*(\d)\b\s*(?:de forca\s*)?([^.;?!,]*?)(?=\s*(?:,|\be grau\b|\bgrau\b|[.;?!]|$))/g;
      let m;
      while ((m = re.exec(s.n))) {
        const g = +m[1];
        if (g > 5) { C.alerta('aviso', `Força: grau ${g} fora da escala 0–5 – ignorado.`); continue; }
        const alvo = m[2].replace(/^(?:em|no|na|nos|nas|de|do|da)\s+/, '').trim();
        forca.push(`Grau ${g}${alvo ? ' – ' + alvo : ''}`);
        if (!evF.includes(s)) evF.push(s);
      }
    }
    if (forca.length) C.texto('forca_muscular', forca.join('; '), 'media', evF);

    const MOV = 'flexao plantar|dorsiflexao|flexao|extensao|abducao|aducao|rotacao interna|rotacao externa|pronacao|supinacao|inversao|eversao';
    const adm = [], evA = [];
    const re1 = new RegExp(`\\b(${MOV})\\b([^.?!]{0,40}?)(\\d{1,3})\\s*(?:graus|°)`);
    const re2 = new RegExp(`\\b(\\d{1,3})\\s*(?:graus|°)\\s*(?:de\\s+)?(${MOV})\\b([^.?!,]{0,30})`);
    for (const [m, s] of matches(incl, re1)) {
      const g = +m[3];
      if (g > 180) { C.alerta('aviso', `ADM: ${g}° rejeitado (>180°).`); continue; }
      adm.push(`${m[1]}${m[2].trim() ? ' ' + m[2].trim() : ''}: ${g}°`); evA.push(s);
    }
    for (const [m, s] of matches(incl, re2)) {
      const g = +m[1];
      if (g > 180) continue;
      const txt = `${m[2]}${m[3].trim() ? ' ' + m[3].trim() : ''}: ${g}°`;
      if (!adm.some((a) => a.startsWith(m[2]) && a.endsWith(`${g}°`))) { adm.push(txt); evA.push(s); }
    }
    if (adm.length) C.texto('adm', adm.join('; '), 'media', evA);
  }

  // ---------------- Escalas funcionais
  {
    const ESC = [
      { key: 'mrc_soma', rot: 'MRC (soma)', re: /\b(?:mrc|medical research council)\b(?! (?:de|da) dispneia)(?:\s*(?:soma|total|escore|score))?\s*(?:e\s*|de\s*|igual a\s*|:\s*|deu\s*)?(\d{1,2})\b/, min: 0, max: 60 },
      { key: 'barthel', rot: 'Barthel', re: /\bbarthel\b\D{0,20}?(\d{1,3})\b/, min: 0, max: 100 },
      { key: 'berg', rot: 'Berg', re: /\b(?:escala de )?berg\b\D{0,20}?(\d{1,2})\b/, min: 0, max: 56 },
      { key: 'mif', rot: 'MIF', re: /\b(?:mif|medida de independencia funcional)\b\D{0,20}?(\d{2,3})\b/, min: 18, max: 126 },
      { key: 'tc6_m', rot: 'TC6', re: /\b(?:tc6m?|teste de caminhada(?: de 6 minutos)?|caminhada de 6 minutos)\b[^.?!]{0,50}?(\d{2,4})\s*(?:m\b|metros)/, min: 0, max: 1200 },
      { key: 'tug_s', rot: 'TUG', re: /\b(?:tug|timed up and go|levanta e anda|levantar e andar)\b[^.?!]{0,50}?(\d{1,3}(?:\.\d)?)\s*(?:s\b|segundos)/, min: 1, max: 300 },
      { key: 'borg', rot: 'Borg', re: /\bborg\b\D{0,20}?(\d{1,2})\b/, min: 0, max: 20 },
      { key: 'glasgow', rot: 'Glasgow', re: /\bglasgow\b\D{0,20}?(\d{1,2})\b/, min: 3, max: 15 },
      { key: 'mmrc', rot: 'mMRC', re: /\b(?:mmrc|mrc (?:de|da) dispneia|escala de dispneia)\b\D{0,20}?(\d)\b/, min: 0, max: 4 },
    ];
    for (const e of ESC) {
      const cands = [...matches(incl, e.re)].map(([m, s]) => ({ valor: num(m[1]), seg: s, conf: 'alta' }));
      C.numerico(e.key, e.rot, cands, e.min, e.max);
    }
  }

  // ---------------- Conduta e objetivos (fala do fisioterapeuta)
  {
    const RE_COND = /\b(conduta|vamos (?:fazer|trabalhar|iniciar|comecar|realizar)|plano (?:terapeutico|de tratamento)|vou (?:passar|orientar|prescrever|fazer)|orient(?:ei|acao|acoes|ado|ada)|prescri\w*|cinesioterapia|fisioterapia respiratoria|treino de|exercicios? de)\b/;
    const RE_OBJ = /\b(objetivos?|metas?)\b/;
    const cond = [], obj = [], evC = [], evO = [];
    for (const s of incl) {
      if (s.falante === 'paciente' || s.falante === 'acompanhante') continue;
      for (const frase of s.orig.split(/(?<=[.!?])\s+/)) {
        const fn = numerosPorExtenso(norm(frase));
        if (RE_OBJ.test(fn)) { obj.push(frase); evO.push(s); }
        else if (RE_COND.test(fn)) { cond.push(frase); evC.push(s); }
      }
    }
    if (cond.length) C.texto('conduta', cond.join(' '), 'media', evC);
    if (obj.length) C.texto('objetivos', obj.join(' '), 'media', evO);
  }

  // ---------------- Verificações finais
  for (const k of ['paciente_nome', 'prontuario', 'diagnostico_principal']) {
    if (!C.campos[k]) C.alerta('aviso', `Campo obrigatório não identificado na fala: ${k.replace('_', ' ')} – preencha manualmente.`);
  }
  const baixa = Object.entries(C.campos).filter(([, v]) => v.confianca === 'baixa').map(([k]) => k);
  if (baixa.length) C.alerta('info', `Campos com baixa confiança (revise com atenção): ${baixa.join(', ')}.`);

  return {
    campos: C.campos,
    alertas: C.alertas,
    segmentos: segs,
    termos: { diagnosticos: diags, comorbidades: comorb },
    versao: NLP_VERSAO,
  };
}
