import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extrair } from '../js/nlp.js';
import { EXEMPLO_SEGMENTOS } from '../js/exemplo.js';
import { PATOLOGIAS_PADRAO, extrairRoteiro, sugerirPatologia, agregar, estudosDaPatologia, regexDoItem } from '../js/patologias.js';

const valores = (r) => Object.fromEntries(Object.entries(r.campos).map(([k, v]) => [k, v.valor]));
const seg = (falante, texto) => ({ falante, texto });
const pat = (id) => PATOLOGIAS_PADRAO.find((p) => p.id === id);

test('repositório padrão: ids únicos, roteiros válidos', () => {
  const ids = new Set(PATOLOGIAS_PADRAO.map((p) => p.id));
  assert.equal(ids.size, PATOLOGIAS_PADRAO.length);
  for (const p of PATOLOGIAS_PADRAO) {
    assert.ok(p.roteiro.length >= 3, p.nome);
    for (const it of p.roteiro) assert.ok(regexDoItem(it), `${p.nome}/${it.id}`);
  }
});

test('anamnese comum extraída da conversa', () => {
  const v = valores(extrair(EXEMPLO_SEGMENTOS));
  assert.match(v.cirurgias_previas, /vesícula/);
  assert.equal(v.alergias, 'Nega alergias');
  assert.match(v.moradia, /filha/);
  assert.match(v.ocupacao, /costureira/);
  assert.match(v.funcionalidade_previa, /andava sozinha/);
});

test('sugestão de patologia pelo diagnóstico / CID', () => {
  assert.equal(sugerirPatologia(PATOLOGIAS_PADRAO, valores(extrair(EXEMPLO_SEGMENTOS))).id, 'avc');
  assert.equal(sugerirPatologia(PATOLOGIAS_PADRAO, { cid10: 'S72.0' }).id, 'fx_femur');
  assert.equal(sugerirPatologia(PATOLOGIAS_PADRAO, { diagnostico_principal: 'Doença Pulmonar Obstrutiva Crônica (DPOC)', cid10: 'J44.9' }).id, 'dpoc');
  assert.equal(sugerirPatologia(PATOLOGIAS_PADRAO, { diagnostico_principal: 'Nada a ver' }), null);
});

test('roteiro específico do AVC', () => {
  const r = extrairRoteiro(EXEMPLO_SEGMENTOS, pat('avc'));
  assert.equal(r.lado.valor, 'direito');
  assert.equal(r.tipo.valor, 'isquêmico');
  assert.equal(r.degl.valor, 'Não');
});

test('roteiro específico da DPOC (pergunta + resposta, sim/não, negação)', () => {
  const segs = [
    seg('fisio', 'O senhor usa oxigênio em casa?'), seg('paciente', 'Uso sim, dois litros.'),
    seg('fisio', 'Tem tosse com catarro?'), seg('paciente', 'Não.'),
    seg('fisio', 'Quantas internações teve no último ano?'), seg('paciente', 'Fui internado três vezes por crise.'),
  ];
  const r = extrairRoteiro(segs, pat('dpoc'));
  assert.equal(r.o2_dom.valor, 'Sim');
  assert.equal(r.secrecao.valor, 'Não');
  assert.match(r.exacerb.valor, /três vezes/);
});

test('GUARDRAIL: roteiro ignora vozes do ambiente', () => {
  const segs = [seg('ambiente', 'O paciente do lado usa oxigênio em casa.'), seg('fisio', 'Vamos começar.')];
  assert.deepEqual(extrairRoteiro(segs, pat('dpoc')), {});
});

test('agregação por patologia (perfil do repositório)', () => {
  const regs = [
    { valores: { idade: 60, sexo: 'Feminino', comorbidades: 'Hipertensão arterial (HAS); Diabetes mellitus', dor_eva: 6, prontuario: '1' }, roteiro: [{ id: 'lado', valor: 'direito' }] },
    { valores: { idade: 70, sexo: 'Masculino', comorbidades: 'Hipertensão arterial (HAS)', dor_eva: 4, prontuario: '2' }, roteiro: [{ id: 'lado', valor: 'direito' }] },
    { valores: { idade: 80, sexo: 'Feminino', comorbidades: '', prontuario: '3' }, roteiro: [{ id: 'lado', valor: 'esquerdo' }] },
  ];
  const a = agregar(regs, pat('avc'));
  assert.equal(a.n, 3);
  assert.deepEqual(a.idade, { media: 70, min: 60, max: 80 });
  assert.deepEqual(a.comorbidades[0], ['Hipertensão arterial (HAS)', 2]);
  assert.equal(a.eva, 5);
  assert.deepEqual(a.roteiro.lado.top[0], ['direito', 2]);
});

test('estudos vinculados à patologia', () => {
  const estudos = [{ titulo: 'Marcha pós-AVC', patologias: 'AVC' }, { titulo: 'Reab pulmonar', cids: 'J44' }];
  assert.deepEqual(estudosDaPatologia(estudos, pat('avc')).map((e) => e.titulo), ['Marcha pós-AVC']);
  assert.deepEqual(estudosDaPatologia(estudos, pat('dpoc')).map((e) => e.titulo), ['Reab pulmonar']);
});
