// Teste da separação de vozes com "vozes" sintéticas (fonte glotal + formantes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { voz, ruido, concat, FISIO, PAC, OUTRO } from './sintetico.mjs';
import { analisarQuadros, nivelRuido, limiarDeFala, janelas, montarModelo, qualidadeSeparacao, atribuirJanelas, rotularSegmentos, amostraDeVoz } from '../js/speaker.js';


test('calibração separa fisioterapeuta, paciente e marca voz estranha como ambiente', async () => {
  const qr = await analisarQuadros(ruido(3));
  const nr = nivelRuido(qr);
  const aF = await amostraDeVoz(voz(10, { ...FISIO, seed: 2 }), nr);
  const aP = await amostraDeVoz(voz(10, { ...PAC, seed: 3 }), nr);
  assert.ok(aF.vetores.length > 20 && aP.vetores.length > 20);
  const modelo = montarModelo({ fisio: aF.vetores, paciente: aP.vetores });
  const q = qualidadeSeparacao(modelo);
  assert.notEqual(q.rotulo, 'baixa');

  // sessão: 6 s fisio, 2 s silêncio, 6 s paciente, 2 s silêncio, 6 s outra pessoa
  const sessao = concat(voz(6, { ...FISIO, seed: 11 }), ruido(2), voz(6, { ...PAC, seed: 12 }), ruido(2), voz(6, { ...OUTRO, seed: 13 }));
  const lim = limiarDeFala(nr);
  const qs = await analisarQuadros(sessao, { limiarFala: lim });
  const jr = atribuirJanelas(janelas(qs, lim), modelo, 3);
  const segs = rotularSegmentos([
    { inicio: 0.5, fim: 5.5, texto: 'fala do fisio' },
    { inicio: 8.5, fim: 13.5, texto: 'fala do paciente' },
    { inicio: 16.5, fim: 21.5, texto: 'fala de outra pessoa' },
  ], jr);
  assert.equal(segs[0].falante, 'fisio');
  assert.equal(segs[1].falante, 'paciente');
  assert.equal(segs[2].falante, 'ambiente');
});

test('sem calibração, todos os trechos ficam como não identificados', () => {
  const s = rotularSegmentos([{ inicio: 0, fim: 2, texto: 'x' }], null);
  assert.equal(s[0].falante, 'nao_identificado');
});
