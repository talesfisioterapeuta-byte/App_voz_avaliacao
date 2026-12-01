// =============================================================================
// Fila de envio (outbox) – nada se perde sem internet
// -----------------------------------------------------------------------------
// Avaliações, avisos aos pesquisadores e a lista de estudos entram numa fila
// guardada no aparelho. A fila é enviada ao Google Apps Script assim que houver
// conexão (ao abrir o app, quando a internet volta e a cada minuto).
// O módulo recebe as funções de armazenamento/envio por injeção para ser testável.
// =============================================================================

/**
 * @param {{listar:Function, salvar:Function, remover:Function, enviar:(tipo, dados)=>Promise, aoConfirmar?:(item, resposta)=>Promise, novoId:Function, agora?:()=>string}} io
 */
export function criarFila(io) {
  const agora = io.agora || (() => new Date().toISOString());
  let processando = null;

  async function enfileirar(tipo, dados, { ref = {}, unico = null } = {}) {
    // "unico": substitui item pendente com a mesma chave (ex.: lista de estudos)
    if (unico) {
      for (const it of await io.listar()) if (it.unico === unico) await io.remover(it.id);
    }
    const item = { id: io.novoId('fila_'), tipo, dados, ref, unico, criado_em: agora(), tentativas: 0, ultimoErro: '' };
    await io.salvar(item);
    return item;
  }

  async function pendentes() {
    return (await io.listar()).sort((a, b) => a.criado_em.localeCompare(b.criado_em));
  }

  /** Envia os itens em ordem. Para no primeiro erro de rede (tenta de novo depois). */
  async function processar() {
    if (processando) return processando;
    processando = (async () => {
      let enviados = 0, falhas = 0;
      for (const item of await pendentes()) {
        try {
          const resp = await io.enviar(item.tipo, item.dados);
          await io.remover(item.id);
          if (io.aoConfirmar) await io.aoConfirmar(item, resp);
          enviados++;
        } catch (err) {
          falhas++;
          const msg = String(err?.message || err);
          await io.salvar({ ...item, tentativas: item.tentativas + 1, ultimoErro: msg, ultima_tentativa: agora() });
          // erro do próprio item (sem e-mail, cota de e-mail, permissão): segue para os próximos; erro de rede: para e tenta depois
          if (!/sem e-mail|inválid|cota|apenas o moderador/i.test(msg)) break;
        }
      }
      return { enviados, falhas, restantes: (await io.listar()).length };
    })();
    try { return await processando; } finally { processando = null; }
  }

  return { enfileirar, processar, pendentes };
}
