import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarFila } from '../js/fila.js';
import { completude, chavePaciente, historico, evolucao } from '../js/qualidade.js';
import { montarNotificacao, emailsDoEstudo, estudosParaPlanilha, avaliarElegibilidade } from '../js/research.js';
import { extrair } from '../js/nlp.js';

function filaEmMemoria(enviar) {
  const store = new Map();
  let n = 0, t = 0;
  const confirmados = [];
  const f = criarFila({
    listar: async () => [...store.values()].map((x) => ({ ...x })),
    salvar: async (o) => { store.set(o.id, { ...o }); },
    remover: async (id) => { store.delete(id); },
    novoId: (p) => p + ++n,
    agora: () => new Date(Date.UTC(2026, 0, 1, 0, 0, t++)).toISOString(),
    enviar,
    aoConfirmar: async (item) => confirmados.push(item.id),
  });
  return { f, store, confirmados };
}

test('fila: sem internet nada se perde; envia em ordem quando volta', async () => {
  let online = false;
  const enviados = [];
  const { f, store, confirmados } = filaEmMemoria(async (tipo, dados) => {
    if (!online) throw new Error('Sem internet no momento.');
    enviados.push(dados.n);
    return { ok: true };
  });
  await f.enfileirar('avaliacao', { n: 1 });
  await f.enfileirar('notificacao', { n: 2 });
  let r = await f.processar();
  assert.deepEqual(r, { enviados: 0, falhas: 1, restantes: 2 });
  assert.equal([...store.values()].find((x) => x.dados.n === 1).tentativas, 1);
  online = true;
  r = await f.processar();
  assert.deepEqual(enviados, [1, 2]);
  assert.equal(r.restantes, 0);
  assert.equal(confirmados.length, 2);
});

test('fila: item "único" substitui o pendente (lista de estudos)', async () => {
  const { f, store } = filaEmMemoria(async () => { throw new Error('offline'); });
  await f.enfileirar('estudos', { v: 1 }, { unico: 'estudos' });
  await f.enfileirar('estudos', { v: 2 }, { unico: 'estudos' });
  assert.equal(store.size, 1);
  assert.equal([...store.values()][0].dados.v, 2);
});

test('fila: erro de um item (sem e-mail) não trava os demais', async () => {
  const enviados = [];
  const { f, store } = filaEmMemoria(async (tipo, d) => { if (d.ruim) throw new Error('Estudo sem e-mail cadastrado.'); enviados.push(d.n); });
  await f.enfileirar('notificacao', { ruim: true });
  await f.enfileirar('notificacao', { n: 2 });
  await f.processar();
  assert.deepEqual(enviados, [2]);
  assert.equal(store.size, 1);
});

test('completude: mostra o que falta perguntar', () => {
  const c = completude({ paciente_nome: 'Ana', prontuario: '1', comorbidades_negadas: 'Diabetes' }, [{ id: 'lado', pergunta: 'Qual lado?' }], {});
  assert.ok(c.pct < 30);
  assert.ok(c.faltando.includes('Sexo'));
  assert.ok(!c.faltando.includes('Comorbidades (ou negadas)'), 'comorbidades negadas contam como captadas');
  assert.deepEqual(c.faltandoEsp, ['Qual lado?']);
  assert.equal(c.nivel, 'erro');
});

test('histórico e evolução do paciente (reavaliações)', () => {
  const regs = [
    { id: 'a', criado_em: '2026-01-01T10:00:00Z', valores: { prontuario: '45.87', dor_eva: 8, berg: 30, spo2: 92 } },
    { id: 'b', criado_em: '2026-01-15T10:00:00Z', valores: { prontuario: '4587', dor_eva: 5, berg: 41 } },
    { id: 'c', criado_em: '2026-01-10T10:00:00Z', valores: { prontuario: '9999', dor_eva: 2 } },
  ];
  const ch = chavePaciente(regs[0].valores);
  assert.equal(ch, chavePaciente(regs[1].valores), 'prontuário com e sem pontuação é o mesmo paciente');
  const h = historico(regs, ch);
  assert.deepEqual(h.map((x) => [x.registro.id, x.numero, x.dias]), [['a', 1, 0], ['b', 2, 14]]);
  const e = Object.fromEntries(evolucao(h).map((m) => [m.key, m]));
  assert.equal(e.dor_eva.diferenca, -3);
  assert.equal(e.dor_eva.sentido, 'melhora');
  assert.equal(e.berg.sentido, 'melhora');
  assert.equal(e.spo2.valores.length, 1);
});

test('tipo de avaliação reconhecido na fala do fisioterapeuta', () => {
  assert.equal(extrair([{ falante: 'fisio', texto: 'Hoje é a reavaliação da paciente.' }]).campos.tipo_avaliacao.valor, 'Reavaliação');
  assert.equal(extrair([{ falante: 'fisio', texto: 'Paciente recebe alta hoje.' }]).campos.tipo_avaliacao.valor, 'Alta');
  assert.equal(extrair([{ falante: 'paciente', texto: 'Quero alta logo.' }]).campos.tipo_avaliacao, undefined);
});

test('aviso estruturado ao pesquisador: vários e-mails, iniciais quando configurado', () => {
  const estudo = { id: 'e1', titulo: 'Marcha pós-AVC', coordenador: 'Dra. Ana', email: 'ana@x.org; bia@x.org, invalido', patologias: 'AVC' };
  assert.deepEqual(emailsDoEstudo(estudo), ['ana@x.org', 'bia@x.org']);
  const av = { id: 'av1', paciente_nome: 'Maria Aparecida da Silva', prontuario: '1', idade: 67, diagnostico_principal: 'Acidente Vascular Cerebral (AVC)', cid10: 'I64', fisioterapeuta: 'Carlos', crefito: '123', criado_em: '2026-01-01T00:00:00Z' };
  const r = { estudo, ...avaliarElegibilidade(estudo, av) };
  const n = montarNotificacao(r, av, {}, 'nt1');
  assert.equal(n.para, 'ana@x.org,bia@x.org');
  assert.equal(n.paciente, 'Maria Aparecida da Silva');
  assert.equal(n.fisioterapeuta, 'Carlos – CREFITO 123');
  assert.equal(n.status_codigo, 'elegivel');
  assert.equal(montarNotificacao(r, av, { identificacaoNotificacao: 'iniciais' }, 'nt1').paciente, 'M.A.S.');
  assert.equal(estudosParaPlanilha([estudo])[0].resumo, 'diario');
});
