// Sala barulhenta: ruído de fundo constante (burburinho + chiado + zumbido elétrico)
// e uma terceira pessoa falando alto. Só fisioterapeuta e paciente devem chegar à transcrição.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { voz, ruido, concat, somar, zumbido, FISIO, PAC, OUTRO } from './sintetico.mjs';
import { analisarQuadros, nivelRuido, limiarDeFala, janelas, montarModelo, atribuirJanelas, rotularSegmentos, amostraDeVoz, SR } from '../js/speaker.js';
import { perfilRuido, reduzirRuido, relacaoVozRuido, intervalosDaSessao, compactar, tempoOriginal } from '../js/denoise.js';

// fundo da sala: chiado + zumbido 60 Hz + burburinho distante (duas vozes baixas)
const fundo = (seg, seed) => somar(
  ruido(seg, 0.03, seed),
  zumbido(seg, 0.02),
  voz(seg, { f0: 140, formantes: [[500, 80], [1500, 120], [2600, 150]], amp: 0.05, seed: seed + 1 }),
  voz(seg, { f0: 190, formantes: [[700, 90], [1900, 130], [3000, 180]], amp: 0.05, seed: seed + 2 }),
);
const comFundo = (sinal, seed) => somar(sinal, fundo(sinal.length / SR, seed));
const rms = (x) => Math.sqrt(x.reduce((a, b) => a + b * b, 0) / x.length);

test('subtração espectral reduz o ruído da sala e preserva a voz', async () => {
  const amostraRuido = fundo(5, 100);
  const perfil = perfilRuido(amostraRuido);
  const ruidoLimpo = await reduzirRuido(fundo(5, 200), perfil);
  assert.ok(rms(ruidoLimpo) < rms(fundo(5, 200)) * 0.5, 'ruído deve cair mais de 6 dB');
  const vozRuidosa = comFundo(voz(6, { ...FISIO, seed: 5 }), 300);
  const antes = relacaoVozRuido(vozRuidosa, rms(amostraRuido));
  const limpa = await reduzirRuido(vozRuidosa, perfil);
  const depois = relacaoVozRuido(limpa, rms(await reduzirRuido(amostraRuido, perfil)));
  assert.ok(depois > antes + 3, `SNR deve melhorar (antes ${antes} dB, depois ${depois} dB)`);
});

test('portão de vozes: só fisioterapeuta e paciente vão para a transcrição', async () => {
  // 1º teste (calibração): ruído da sala, depois fisio, depois paciente – todos com o fundo real
  const amostraRuido = fundo(5, 10);
  const perfil = perfilRuido(amostraRuido);
  const ruidoPos = nivelRuido(await analisarQuadros(await reduzirRuido(amostraRuido, perfil)));
  const aF = await amostraDeVoz(await reduzirRuido(comFundo(voz(10, { ...FISIO, seed: 2 }), 20), perfil), ruidoPos);
  const aP = await amostraDeVoz(await reduzirRuido(comFundo(voz(10, { ...PAC, seed: 3 }), 30), perfil), ruidoPos);
  const modelo = montarModelo({ fisio: aF.vetores, paciente: aP.vetores });

  // sessão: fisio 0–6 s | pausa | paciente 8–14 s | pausa | intrusa alta 16–22 s | pausa | fisio 24–28 s
  const sessao = comFundo(concat(
    voz(6, { ...FISIO, seed: 11 }), ruido(2, 0.0005), voz(6, { ...PAC, seed: 12 }), ruido(2, 0.0005),
    voz(6, { ...OUTRO, amp: 0.3, seed: 13 }), ruido(2, 0.0005), voz(4, { ...FISIO, seed: 14 }),
  ), 40);
  const limpa = await reduzirRuido(sessao, perfil);
  const lim = limiarDeFala(ruidoPos);
  const jr = atribuirJanelas(janelas(await analisarQuadros(limpa, { limiarFala: lim }), lim), modelo, 3);
  const iv = intervalosDaSessao(jr);
  const cobre = (a, b) => iv.some(([x, y]) => x <= a && y >= b);
  const toca = (a, b) => iv.some(([x, y]) => x < b && y > a);
  assert.ok(cobre(1, 5), 'fala do fisioterapeuta mantida');
  assert.ok(cobre(9, 13), 'fala do paciente mantida');
  assert.ok(cobre(25, 27), 'segunda fala do fisioterapeuta mantida');
  assert.ok(!toca(17, 21), 'voz estranha à sessão bloqueada');

  const { audio, mapa, segundosMantidos } = compactar(limpa, iv);
  assert.ok(audio.length < limpa.length, 'áudio enviado ao transcritor é menor');
  assert.ok(segundosMantidos > 14 && segundosMantidos < 22);
  // tempo de um trecho do paciente no áudio compactado volta ao tempo original
  const mPac = mapa.find((m) => m.orig >= 7 && m.orig < 10);
  assert.ok(Math.abs(tempoOriginal(mPac.comp + 2, mapa) - (mPac.orig + 2)) < 1e-6);

  // texto que o transcritor "inventar" fora das vozes da sessão é descartado
  const segs = rotularSegmentos([{ inicio: 17, fim: 21, texto: 'fala intrusa' }, { inicio: 9, fim: 13, texto: 'paciente' }], jr, { portao: true });
  assert.equal(segs[0].falante, 'ambiente');
  assert.equal(segs[1].falante, 'paciente');
});
