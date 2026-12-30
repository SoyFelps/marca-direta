(async () => {
  'use strict';
  if (window.top !== window.self) return; // não abre dentro de outro site

  // Chave pública do projeto. Quem protege os dados é o banco, que exige a conta autorizada e o código do 2FA.
  const API = 'https://xsnubphqakjyhoaeoufc.supabase.co';
  const CHAVE = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhzbnVicGhxYWtqeWhvYWVvdWZjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTEzMTY5OTYsImV4cCI6MjEwNjg5Mjk5Nn0.3B3C-G6jaR3GR2vebyhAQ_S6SbAL5insFD-kpcw_rp0';
  const GUARDADO = 'md_conversas';
  const DEMO = location.hostname === 'localhost' && location.search.startsWith('?demo');
  if (DEMO) await import('/conversas/demo-local.js');

  const $ = (seletor) => document.querySelector(seletor);
  // Tudo que vem do banco entra como texto, nunca como HTML: quem escreve são desconhecidos.
  const el = (tag, props = {}, ...filhos) => {
    const no = Object.assign(document.createElement(tag), props);
    no.append(...filhos.filter((f) => f !== null && f !== undefined));
    return no;
  };

  // ---------- Sessão: fica no aparelho até sair ou completar 30 dias ----------
  const lerSessao = () => { try { return JSON.parse(localStorage.getItem(GUARDADO)); } catch { return null; } };
  const guardar = (nova) => {
    if (nova) localStorage.setItem(GUARDADO, JSON.stringify({ access: nova.access_token, refresh: nova.refresh_token, expira: Date.now() + nova.expires_in * 1000 }));
    else localStorage.removeItem(GUARDADO);
  };
  const nivel = () => {
    try { return JSON.parse(atob(lerSessao().access.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).aal; } catch { return ''; }
  };

  async function chamar(caminho, { metodo = 'POST', corpo, token } = {}) {
    let resposta;
    try {
      resposta = await fetch(API + caminho, {
        method: metodo,
        headers: { apikey: CHAVE, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: corpo === undefined ? undefined : JSON.stringify(corpo),
        signal: AbortSignal.timeout(45000),
      });
    } catch {
      throw Object.assign(new Error('Sem conexão. Tente de novo.'), { status: 0 });
    }
    const dados = await resposta.json().catch(() => null);
    if (!resposta.ok) {
      const mensagem = resposta.status === 429 ? 'Muitas tentativas. Espere alguns minutos.' : dados?.erro || 'Não foi possível concluir. Tente de novo.';
      throw Object.assign(new Error(mensagem), { status: resposta.status, codigo: dados?.error_code || dados?.code });
    }
    return dados;
  }

  // Uma renovação por vez, mesmo com o app aberto em duas janelas: o token de renovação só vale uma vez
  const trancar = (acao) => (navigator.locks ? navigator.locks.request('md_conversas', acao) : acao());
  let renovacao = null;
  const renovar = () => trancar(async () => {
    const s = lerSessao();
    if (!s || s.expira - Date.now() >= 60000) return;
    try { guardar(await chamar('/auth/v1/token?grant_type=refresh_token', { corpo: { refresh_token: s.refresh } })); }
    catch (erro) { throw erro.status >= 400 && erro.status < 500 && erro.status !== 429 ? Object.assign(erro, { status: 401 }) : erro; }
  });
  async function comSessao(caminho, opcoes = {}) {
    if (lerSessao()?.expira - Date.now() < 60000) await (renovacao ||= renovar().finally(() => { renovacao = null; }));
    const s = lerSessao();
    if (!s) throw Object.assign(new Error('Entre de novo.'), { status: 401 });
    return chamar(caminho, { ...opcoes, token: s.access });
  }
  const banco = (nome, corpo = {}) => comSessao(`/rest/v1/rpc/${nome}`, { corpo });

  // ---------- Entrada ----------
  let fator = null;
  function mostrar(tela) {
    $('#entrada').hidden = tela === 'app';
    $('#app').hidden = tela !== 'app';
    $('#form-login').hidden = tela !== 'login';
    $('#form-codigo').hidden = tela !== 'codigo';
    if (tela === 'login') $('#email').focus();
    if (tela === 'codigo') { $('#codigo').value = ''; $('#codigo').focus(); }
  }

  async function sair(aviso = '') {
    const token = lerSessao()?.access;
    clearTimeout(relogio);
    fator = null; avisosAtivos = false; lista = []; conversa = null; aberta = ''; geracao += 1;
    rascunhos.clear();
    $('#itens').replaceChildren(); $('#mensagens').replaceChildren(); $('#dados').replaceChildren(); $('#compromissos').replaceChildren(); $('#atalhos').replaceChildren(); $('#conectados').replaceChildren(); $('#app').classList.remove('na-agenda', 'nos-aparelhos', 'aberta'); agenda = null; vistoEm = 0; endereco = null; $('#texto').value = ''; $('#senha').value = '';
    $('#form-login .erro').textContent = aviso;
    navigator.clearAppBadge?.().catch(() => null);
    guardar(null);
    mostrar('login');
    // Este aparelho para de receber notificações, que mostram trechos das conversas
    try {
      const inscricao = await (await navigator.serviceWorker?.getRegistration('/conversas/'))?.pushManager?.getSubscription();
      if (inscricao) {
        if (token) await chamar('/rest/v1/rpc/conversas_aparelho', { token, corpo: { p_endpoint: inscricao.endpoint, p_p256dh: null, p_auth: null } }).catch(() => null);
        await inscricao.unsubscribe();
      }
    } catch { /* sem notificações neste aparelho */ }
    if (token) await chamar('/auth/v1/logout?scope=local', { token }).catch(() => null);
  }
  document.querySelectorAll('[data-sair]').forEach((b) => b.addEventListener('click', () => sair()));

  const aoEnviar = (seletor, acao) => {
    const form = $(seletor);
    form.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      const botao = form.querySelector('.btn'), erro = form.querySelector('.erro');
      erro.textContent = '';
      botao.disabled = true;
      try { await acao(); } catch (falha) { erro.textContent = falha.message; } finally { botao.disabled = false; }
    });
  };
  aoEnviar('#form-login', async () => {
    try {
      guardar(await chamar('/auth/v1/token?grant_type=password', { corpo: { email: $('#email').value.trim(), password: $('#senha').value } }));
    } catch (falha) {
      if (falha.status === 400) falha.message = 'E-mail ou senha incorretos.';
      throw falha;
    }
    $('#senha').value = '';
    const usuario = await comSessao('/auth/v1/user', { metodo: 'GET' });
    fator = (usuario.factors || []).find((f) => f.factor_type === 'totp' && f.status === 'verified')?.id;
    if (!fator) { guardar(null); throw new Error('Ative primeiro o 2FA em marcadireta.com.br/painel.'); }
    mostrar('codigo');
  });
  aoEnviar('#form-codigo', async () => {
    try {
      const desafio = await comSessao(`/auth/v1/factors/${fator}/challenge`, { corpo: {} });
      guardar(await comSessao(`/auth/v1/factors/${fator}/verify`, { corpo: { challenge_id: desafio.id, code: $('#codigo').value } }));
    } catch (falha) {
      if (falha.status === 401) return sair('Sua sessão terminou. Entre de novo.');
      if (falha.status >= 400 && falha.status < 500 && falha.status !== 429) falha.message = 'Código incorreto ou vencido. Digite o código atual.';
      $('#codigo').select();
      throw falha;
    }
    abrirApp();
  });

  // ---------- Formatação ----------
  const FUSO = { timeZone: 'America/Sao_Paulo' };
  const hora = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { ...FUSO, hour: '2-digit', minute: '2-digit' });
  const dia = (iso) => new Date(iso).toLocaleDateString('en-CA', FUSO);
  const DIA_MS = 86400000;
  const nomeDoDia = (iso) => {
    if (dia(iso) === dia(Date.now())) return 'Hoje';
    if (dia(iso) === dia(Date.now() - DIA_MS)) return 'Ontem';
    return new Date(iso).toLocaleDateString('pt-BR', { ...FUSO, day: '2-digit', month: '2-digit', year: 'numeric' });
  };
  const curto = (iso) => (dia(iso) === dia(Date.now()) ? hora(iso) : nomeDoDia(iso).replace(/\/\d{4}$/, ''));
  const reuniao = (data, h) => `${data.split('-').reverse().slice(0, 2).join('/')} às ${h.slice(0, 5)}`;
  const telefone = (t) => String(t || '').replace(/\D/g, '').replace(/^55(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3');

  // ---------- Atualização ----------
  let lista = [], conversa = null, aberta = '', geracao = 0, relogio = 0, quantas = 80;
  const rascunhos = new Map();
  let enviando = null; // { id, texto }

  async function tratar(falha, alvo) {
    if (falha.status === 401) return sair('Sua sessão terminou. Entre de novo.');
    if (falha.status === 403) return sair('Por segurança, entre de novo.');
    alvo.textContent = falha.message;
  }
  async function atualizar() {
    clearTimeout(relogio);
    if ($('#app').hidden) return;
    const minha = ++geracao, id = aberta in TELAS ? '' : aberta;
    if (Date.now() - vistoEm > 600000) presenca().catch(() => null);
    try {
      const [l, c] = await Promise.all([banco('conversas_lista'), id ? banco('conversas_ler', { p_id: id, p_quantas: quantas }) : null]);
      if (minha !== geracao) return;
      $('#erro-lista').textContent = '';
      lista = l;
      listar();
      if (id && !c) fechar();
      else if (id) { conversa = c; desenhar(); }
    } catch (falha) {
      if (minha !== geracao) return;
      await tratar(falha, $('#erro-lista'));
    }
    if (minha === geracao && !document.hidden && !$('#app').hidden) relogio = setTimeout(atualizar, aberta ? 4000 : 8000);
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) return clearTimeout(relogio); atualizar(); if (!$('#app').hidden) TELAS[aberta]?.ler(); });
  addEventListener('online', atualizar);

  function listar() {
    const termo = $('#busca').value.trim().toLowerCase();
    const visiveis = lista.filter((c) => !termo || [c.nome, c.marca].some((t) => (t || '').toLowerCase().includes(termo)));
    const esperando = lista.filter((c) => c.espera).length;
    (esperando ? navigator.setAppBadge?.(esperando) : navigator.clearAppBadge?.())?.catch(() => null);
    document.title = `${esperando ? `(${esperando}) ` : ''}Conversas | Marca Direta`;
    const itens = $('#itens'), topo = itens.scrollTop, foco = document.activeElement?.dataset?.id;
    itens.replaceChildren(...(visiveis.length ? visiveis.map((c) => {
      const autor = c.de === 'felipe' ? 'Você: ' : c.de === 'agente' ? 'Agente: ' : '';
      const botao = el('button', { type: 'button', className: 'item' },
        el('strong', { textContent: c.nome || 'Sem nome' }), el('time', { textContent: curto(c.quando) }),
        el('span', { className: 'previa', textContent: c.marca || '' }),
        el('span', { className: c.espera ? 'selo espera' : 'selo', textContent: c.espera ? 'Esperando você' : c.pausada ? 'Com você' : c.reuniao ? 'Reunião marcada' : 'Com o agente' }),
        el('span', { className: 'previa', textContent: `${autor}${c.audio ? 'Áudio: ' : ''}${c.texto || ''}` }));
      botao.dataset.id = c.id;
      botao.setAttribute('aria-current', String(c.id === aberta));
      botao.addEventListener('click', () => abrir(c.id));
      return botao;
    }) : [el('p', { className: 'vazio', textContent: termo ? 'Nenhuma conversa encontrada.' : 'Nenhuma conversa ainda.' })]));
    itens.scrollTop = topo;
    if (foco) itens.querySelector(`[data-id="${CSS.escape(foco)}"]`)?.focus({ preventScroll: true });
  }
  $('#busca').addEventListener('input', listar);

  // Telas que ocupam o lugar da conversa
  const TELAS = { agenda: { classe: 'na-agenda', ler: () => lerAgenda() }, aparelhos: { classe: 'nos-aparelhos', ler: () => lerAparelhos() } };

  // ---------- Conversa ----------
  function trocar(id) {
    if (aberta === id) return;
    if (aberta && !(aberta in TELAS)) rascunhos.set(aberta, $('#texto').value);
    aberta = id; conversa = null; quantas = 80; desenhado = ''; colado = true;
    for (const [nome, tela] of Object.entries(TELAS)) $('#app').classList.toggle(tela.classe, nome === id);
    if (id in TELAS) { listar(); atualizar(); TELAS[id].ler(); return; }
    $('#app').classList.toggle('aberta', Boolean(id));
    $('#nenhuma').hidden = Boolean(id);
    $('#nenhuma').textContent = 'Escolha uma conversa.';
    for (const parte of ['#topo', '#mensagens', '#estado', '#escrever', '#dados']) $(parte).hidden = true;
    $('#quem').setAttribute('aria-expanded', 'false');
    $('#erro-envio').textContent = '';
    if (id) {
      const c = lista.find((x) => x.id === id);
      $('#topo').hidden = false;
      $('#nome').textContent = c?.nome || 'Carregando';
      $('#mini').textContent = c?.marca || '';
      $('#mensagens').hidden = false;
      $('#mensagens').replaceChildren(el('p', { className: 'vazio', textContent: 'Carregando.' }));
      $('#texto').value = rascunhos.get(id) || '';
    }
    listar();
    atualizar();
  }
  // O endereço guarda a conversa aberta, então o botão voltar do celular volta para a lista
  const doEndereco = () => (/^#([0-9a-f-]{36}|agenda|aparelhos)$/.test(location.hash) ? location.hash.slice(1) : '');
  const abrir = (id) => { if (id === aberta) return; if (aberta) history.replaceState(history.state, '', `#${id}`); else history.pushState({ daLista: true }, '', `#${id}`); trocar(id); };
  const fechar = () => { if (history.state?.daLista) history.back(); else { history.replaceState(null, '', location.pathname + location.search); trocar(''); } };
  addEventListener('popstate', () => { if (!$('#app').hidden) trocar(doEndereco()); });
  $('#voltar').addEventListener('click', fechar);
  $('#quem').addEventListener('click', () => { const oculto = !$('#dados').hidden; $('#dados').hidden = oculto; $('#quem').setAttribute('aria-expanded', String(!oculto)); });

  let desenhado = '', colado = true;
  // Quem está no fim da conversa continua no fim quando o teclado abre ou a tela muda de tamanho
  $('#mensagens').addEventListener('scroll', () => { const m = $('#mensagens'); colado = m.scrollHeight - m.scrollTop - m.clientHeight < 80; }, { passive: true });
  new ResizeObserver(() => { if (colado) $('#mensagens').scrollTop = $('#mensagens').scrollHeight; }).observe($('#mensagens'));
  function desenhar() {
    const c = conversa;
    $('#nome').textContent = c.nome || 'Sem nome';
    $('#mini').textContent = [c.marca, c.reuniao ? `reunião ${reuniao(c.reuniao.data, c.reuniao.hora)}` : 'toque para ver os dados'].filter(Boolean).join(' · ');
    const digitos = String(c.telefone || '').replace(/\D/g, '');
    const linha = (rotulo, valor) => (valor ? el('span', {}, `${rotulo}: `, valor) : null);
    const fora = (href, textContent) => el('a', { href, target: '_blank', rel: 'noopener noreferrer', textContent });
    const novos = [linha('Marca', c.marca), linha('Ramo', c.ramo), linha('Telefone', digitos.length >= 10 && fora(`https://wa.me/${digitos.length <= 11 ? '55' : ''}${digitos}`, telefone(digitos.length <= 11 ? `55${digitos}` : digitos))), linha('E-mail', c.email), linha('Código', c.codigo),
      linha('Consulta ao INPI', c.risco && `risco ${c.risco}`), linha('Reunião', c.reuniao && reuniao(c.reuniao.data, c.reuniao.hora)), /^https:\/\/meet\.google\.com\//.test(c.reuniao?.meet) ? fora(c.reuniao.meet, 'Abrir o Google Meet') : null].filter(Boolean);
    if (novos.map((n) => n.textContent).join() !== [...$('#dados').children].map((n) => n.textContent).join()) $('#dados').replaceChildren(...novos);

    const estado = $('#estado'), acao = (textContent, nome) => { const b = el('button', { type: 'button', className: 'ghost', textContent }); b.addEventListener('click', () => agir(nome, b)); return b; };
    const situacao = [c.pausada, c.espera, c.motivo].join('|');
    if (estado.hidden || estado.dataset.situacao !== situacao) {
      estado.dataset.situacao = situacao;
      estado.hidden = false;
      estado.className = c.espera ? 'estado espera' : 'estado';
      estado.replaceChildren(el('p', { textContent: !c.pausada ? 'O agente está cuidando desta conversa.' : c.espera ? (c.motivo ? `O agente chamou você: ${c.motivo}` : 'Esta pessoa está esperando você.') : 'Você está cuidando desta conversa.' }),
        ...(c.pausada ? [acao('Devolver ao agente', 'devolver'), c.espera ? acao('Já resolvi', 'resolver') : null].filter(Boolean) : [acao('Assumir', 'assumir')]));
    }
    falas();
    escrita();
  }

  function falas() {
    const c = conversa, minha = enviando?.id === c.id ? enviando : null;
    const marca = JSON.stringify([c.id, c.mensagens, minha?.texto]);
    if (marca === desenhado) return;
    const caixa = $('#mensagens'), noFim = !desenhado || colado, altura = caixa.scrollHeight, topo = caixa.scrollTop;
    const mais = caixa.dataset.mais === '1';
    caixa.dataset.mais = '';
    desenhado = marca;
    const nos = [];
    if (c.total > c.mensagens.length && quantas < 1000) {
      const b = el('button', { type: 'button', className: 'ghost', id: 'antigas', textContent: 'Ver mensagens anteriores' });
      b.addEventListener('click', () => { b.disabled = true; quantas = Math.min(quantas * 3, 1000); caixa.dataset.mais = '1'; atualizar(); });
      nos.push(b);
    }
    let atual = '';
    for (const m of [...c.mensagens, ...(minha ? [{ de: 'felipe', texto: minha.texto, quando: Date.now(), indo: true }] : [])]) {
      if (dia(m.quando) !== atual) { atual = dia(m.quando); nos.push(el('p', { className: 'dia', textContent: nomeDoDia(m.quando) })); }
      if (m.de === 'sistema') { nos.push(el('p', { className: 'sistema', textContent: `${m.texto} ${hora(m.quando)}` })); continue; }
      const autor = m.de === 'agente' ? 'Agente' : m.de === 'felipe' ? 'Você' : '';
      nos.push(el('div', { className: `fala ${m.de}${m.erro ? ' falhou' : ''}` },
        autor || m.audio ? el('small', { className: 'autor', textContent: autor || 'Áudio transcrito' }) : null,
        m.texto, el('small', { textContent: m.indo ? 'Enviando' : hora(m.quando) }),
        m.erro ? el('small', { className: 'motivo', textContent: `Não chegou: ${m.erro}` }) : null));
    }
    caixa.replaceChildren(...(nos.length ? nos : [el('p', { className: 'vazio', textContent: 'Nenhuma mensagem.' })]));
    caixa.scrollTop = mais ? caixa.scrollHeight - altura + topo : noFim ? caixa.scrollHeight : topo;
  }

  function escrita() {
    const c = conversa, venceu = Date.parse(c.limite) <= Date.now(), falta = Date.parse(c.limite) - Date.now();
    $('#escrever').hidden = false;
    $('#escrever div').hidden = venceu;
    $('#aviso-envio').textContent = venceu ? 'Passaram 24 horas desde a última mensagem do cliente. O WhatsApp só permite responder quando ele escrever de novo.'
      : falta < 3 * 3600000 ? `Você pode responder até ${curto(c.limite)}${dia(c.limite) === dia(Date.now()) ? '' : ` às ${hora(c.limite)}`}.` : c.pausada ? '' : 'Ao enviar, o agente para nesta conversa.';
    $('#aviso-envio').hidden = !$('#aviso-envio').textContent;
    $('#enviar').disabled = Boolean(enviando) || !$('#texto').value.trim();
    crescer();
  }
  function crescer() { const t = $('#texto'); t.style.height = 'auto'; t.style.height = `${t.scrollHeight + 2}px`; }

  async function agir(nome, botao) {
    const id = aberta;
    botao.disabled = true;
    $('#erro-envio').textContent = '';
    try { await banco('conversas_acao', { p_id: id, p_acao: nome }); }
    catch (falha) {
      if (falha.codigo === '55P03') falha.message = 'O agente está terminando uma resposta. Tente de novo em alguns segundos.';
      await tratar(falha, $('#erro-envio'));
    }
    botao.disabled = false;
    await atualizar();
  }

  $('#texto').addEventListener('input', () => { $('#enviar').disabled = Boolean(enviando) || !$('#texto').value.trim(); crescer(); });
  $('#texto').addEventListener('keydown', (e) => {
    // No computador, Enter envia e Shift+Enter pula linha. No celular, Enter pula linha.
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(hover: hover) and (pointer: fine)').matches) { e.preventDefault(); $('#escrever').requestSubmit(); }
  });
  $('#escrever').addEventListener('submit', async (evento) => {
    evento.preventDefault();
    const texto = $('#texto').value.trim(), id = aberta;
    if (!texto || enviando || !conversa) return;
    enviando = { id, texto };
    $('#texto').value = '';
    $('#erro-envio').textContent = '';
    falas(); escrita();
    $('#mensagens').scrollTop = $('#mensagens').scrollHeight;
    $('#texto').focus();
    let falha = null;
    try { await comSessao('/functions/v1/conversas/enviar', { corpo: { id, texto } }); } catch (e) { falha = e; }
    if (falha) {
      if (falha.status === 0) falha.message = 'A conexão caiu durante o envio. Confira se a mensagem aparece acima antes de enviar de novo.';
      // O texto volta para a caixa, sem apagar o que foi escrito enquanto isso
      const juntar = (atual) => [texto, atual].filter(Boolean).join('\n');
      if (aberta === id) $('#texto').value = juntar($('#texto').value); else rascunhos.set(id, juntar(rascunhos.get(id)));
      if (falha.status === 401 || falha.status === 403) { enviando = null; return tratar(falha); }
    }
    await atualizar(); // a mensagem registrada entra no lugar da provisória
    enviando = null;
    if (conversa) { falas(); escrita(); }
    if (falha) (aberta === id ? $('#erro-envio') : $('#erro-lista')).textContent = falha.message;
  });

  // ---------- Agenda ----------
  let agenda = null, pedido = 0, tentativa = null; // tentativa: repetir o mesmo bloqueio não cria outro
  const em = (data, h) => Date.parse(`${data}T${h}:00-03:00`);
  const somar = (data, n) => dia(em(data, '12:00') + n * DIA_MS);
  const dataCurta = (ms) => new Date(ms).toLocaleDateString('pt-BR', { ...FUSO, weekday: 'short', day: '2-digit', month: '2-digit' }).replace('.', '');
  const periodo = (de, ate) => {
    const inteiro = hora(de) === '00:00' && hora(ate) === '00:00', ultimo = inteiro ? ate - 1 : ate, mesmo = dia(de) === dia(ultimo);
    if (inteiro) return mesmo ? `${dataCurta(de)}, dia inteiro` : `${dataCurta(de)} a ${dataCurta(ultimo)}, dias inteiros`;
    return mesmo ? `${dataCurta(de)}, das ${hora(de)} às ${hora(ate)}` : `${dataCurta(de)} às ${hora(de)} até ${dataCurta(ate)} às ${hora(ate)}`;
  };
  const avisarAgenda = (texto = '', atencao = false) => { const p = $('#aviso-agenda'); p.textContent = texto; p.hidden = !texto; p.className = atencao ? 'atencao' : ''; };

  /** Lê ou muda a agenda. Devolve true se deu certo; a resposta sempre traz a agenda inteira. */
  async function pedirAgenda(rota, corpo = {}) {
    const meu = ++pedido;
    $('#erro-agenda').textContent = '';
    try {
      const nova = await comSessao(`/functions/v1/conversas/${rota}`, { corpo });
      if (meu === pedido) { agenda = nova; desenharAgenda(); }
      return true;
    } catch (falha) {
      if (falha.status === 401 || falha.status === 403) { await tratar(falha); return false; }
      if (meu === pedido) { $('#erro-agenda').textContent = falha.message; if (!agenda) $('#sem-compromissos').textContent = 'A agenda não foi carregada.'; }
      return false;
    }
  }
  const lerAgenda = () => { desenharAtalhos(); return mudando ? null : pedirAgenda('agenda'); };

  let mudando = false;
  async function mudarAgenda(acao) {
    if (mudando) return;
    mudando = true;
    $('#agenda').querySelectorAll('.rolar button').forEach((b) => { b.disabled = true; });
    avisarAgenda('Salvando.');
    try { await acao(); } finally { mudando = false; $('#periodo .btn').disabled = false; if (agenda) desenharAgenda(); else desenharAtalhos(); }
  }
  const bloquear = (de, ate) => mudarAgenda(async () => {
    if (tentativa?.de !== de || tentativa?.ate !== ate) tentativa = { de, ate, id: crypto.randomUUID() };
    if (!(await pedirAgenda('bloquear', { id: tentativa.id, inicio: new Date(de).toISOString(), fim: new Date(ate).toISOString() }))) return avisarAgenda();
    tentativa = null;
    const dentro = (agenda?.reunioes || []).filter((r) => r.inicio < ate && r.inicio + 20 * 60000 > de);
    avisarAgenda(`Bloqueado: ${periodo(de, ate)}.${dentro.length ? ` Atenção: ${dentro.length === 1 ? 'esta reunião continua marcada' : 'estas reuniões continuam marcadas'}: ${dentro.map((r) => `${r.nome}, ${dataCurta(r.inicio)} às ${hora(r.inicio)}`).join('; ')}.` : ''}`, dentro.length > 0);
  });
  const liberar = (e) => mudarAgenda(async () => {
    const certo = await pedirAgenda('liberar', { id: e.id });
    avisarAgenda(certo ? `Liberado: ${periodo(e.inicio, e.fim)}.` : '');
  });

  function desenharAtalhos() {
    const hoje = dia(Date.now());
    $('#atalhos').replaceChildren(...[['Hoje', hoje], ['Amanhã', somar(hoje, 1)]].map(([nome, data]) => {
      const folga = [0, 6].includes(new Date(`${data}T12:00:00Z`).getUTCDay());
      const opcoes = [['Manhã', '9h às 12h', em(data, '09:00'), em(data, '12:00')], ['Tarde', '14h às 18h', em(data, '14:00'), em(data, '18:00')], ['Dia todo', '', em(data, '00:00'), em(somar(data, 1), '00:00')]];
      return el('div', {}, el('p', {}, nome, el('small', { textContent: ` ${dataCurta(em(data, '12:00'))}${folga ? '. O agente não marca em fins de semana.' : ''}` })),
        el('div', {}, ...opcoes.map(([rotulo, detalhe, de, ate]) => {
          const fechado = agenda?.eventos.some((e) => e.inicio <= de && e.fim >= ate), passou = ate <= Date.now();
          const b = el('button', { type: 'button', className: 'ghost', disabled: mudando || !agenda || fechado || passou }, rotulo, el('small', { textContent: fechado ? 'Bloqueado' : passou ? 'Já passou' : detalhe || 'manhã e tarde' }));
          b.setAttribute('aria-label', `Bloquear ${nome.toLowerCase()}, ${rotulo.toLowerCase()}${fechado ? ' (já bloqueado)' : ''}`);
          b.addEventListener('click', () => bloquear(de, ate));
          return b;
        })));
    }));
  }
  function desenharAgenda() {
    desenharAtalhos();
    const itens = [...agenda.reunioes.map((r) => ({ ...r, fim: r.inicio + 20 * 60000, reuniao: true })), ...agenda.eventos].filter((x) => x.fim > Date.now()).sort((a, b) => a.inicio - b.inicio);
    $('#sem-compromissos').textContent = itens.length ? 'Inclui o que você cria na agenda "Reuniões Marca Direta" do Google.' : 'Nada marcado nem bloqueado.';
    $('#compromissos').replaceChildren(...itens.map((x) => {
      const titulo = x.reuniao ? `Reunião com ${x.nome}${x.marca ? ` (${x.marca})` : ''}` : x.titulo || 'Compromisso sem título';
      const b = x.fixo ? null : el('button', { type: 'button', className: 'ghost', textContent: x.reuniao ? 'Conversa' : 'Liberar', disabled: mudando });
      b?.setAttribute('aria-label', x.reuniao ? `Abrir a conversa com ${x.nome}` : `Liberar ${titulo}, ${periodo(x.inicio, x.fim)}`);
      // Compromisso criado no Google sai de lá também, então pede confirmação
      b?.addEventListener('click', () => { if (x.reuniao) abrir(x.conversa); else if (x.titulo === 'Bloqueado' || confirm(`Apagar "${titulo}" da agenda do Google?`)) liberar(x); });
      return el('li', {}, el('div', {}, el('strong', { textContent: titulo }), el('span', { textContent: periodo(x.inicio, x.fim) })), b);
    }));
  }
  $('#abrir-agenda').addEventListener('click', () => { avisarAgenda(); abrir('agenda'); });
  $('#fechar-agenda').addEventListener('click', fechar);
  $('#inteiro').addEventListener('change', () => { $('#de-hora').hidden = $('#ate-hora').hidden = $('#inteiro').checked; });
  $('#periodo').addEventListener('toggle', () => { const hoje = dia(Date.now()); for (const c of ['#de-dia', '#ate-dia']) { $(c).min = hoje; $(c).value ||= hoje; } });
  $('#de-dia').addEventListener('change', () => { if ($('#ate-dia').value < $('#de-dia').value) $('#ate-dia').value = $('#de-dia').value; });
  $('#periodo form').addEventListener('submit', async (evento) => {
    evento.preventDefault();
    const inteiro = $('#inteiro').checked, de = em($('#de-dia').value, inteiro ? '00:00' : $('#de-hora').value), ate = inteiro ? em(somar($('#ate-dia').value, 1), '00:00') : em($('#ate-dia').value, $('#ate-hora').value);
    if (!(ate > de)) { avisarAgenda(); $('#erro-agenda').textContent = 'O fim precisa ser depois do começo.'; }
    else { await bloquear(de, ate); if (!$('#erro-agenda').textContent) $('#periodo').open = false; }
    $('#agenda .rolar').scrollTop = 0;
  });

  // ---------- Aparelhos ----------
  const APARELHO = 'md_conversas_aparelho';
  let vistoEm = 0, endereco = null, tipo = ''; // endereco: das notificações deste aparelho
  const meuNumero = () => { let id = localStorage.getItem(APARELHO); if (!id) localStorage.setItem(APARELHO, id = crypto.randomUUID()); return id; };
  /** Exemplo: "Celular Android · Chrome · SM-S918B". O modelo só vem quando o navegador informa. */
  async function descrever() {
    const ua = navigator.userAgent, d = navigator.userAgentData, extra = await d?.getHighEntropyValues?.(['model', 'platformVersion']).catch(() => null);
    const marcas = (d?.brands || []).map((b) => b.brand).join();
    const navegador = [[/Edg/, 'Edge'], [/OPR|Opera/, 'Opera'], [/Samsung/, 'Samsung Internet'], [/Firefox|FxiOS/, 'Firefox'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari']].find(([r]) => r.test(marcas + ua))?.[1];
    const sistema = /iphone/i.test(ua) ? 'iPhone' : iphone ? 'iPad' : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Celular Android' : 'Tablet Android')
      : /Windows/.test(ua) ? `Computador Windows${parseInt(extra?.platformVersion, 10) >= 13 ? ' 11' : ''}` : /Macintosh/.test(ua) ? 'Mac' : 'Computador';
    return [sistema, navegador, extra?.model].filter(Boolean).join(' · ');
  }
  /** Diz ao servidor que este aparelho está em uso. */
  async function presenca() {
    vistoEm = Date.now();
    try { await banco('conversas_presenca', { p_aparelho: meuNumero(), p_tipo: tipo ||= await descrever(), p_endpoint: endereco }); }
    catch (falha) { vistoEm = 0; throw falha; }
  }
  const quando = (iso) => `${nomeDoDia(iso).replace(/^[HO]/, (l) => l.toLowerCase())} às ${hora(iso)}`;

  let editando = false;
  async function lerAparelhos() {
    if (editando) return;
    try {
      await presenca();
      const aparelhos = await banco('conversas_sessoes_lista');
      $('#erro-aparelhos').textContent = '';
      if (!editando) desenharAparelhos(aparelhos);
    } catch (falha) {
      await tratar(falha, $('#erro-aparelhos'));
      if (!$('#conectados').children.length) $('#sem-aparelhos').textContent = 'A lista não foi carregada.';
    }
  }
  async function mudarAparelho(botao, nome, corpo, feito) {
    botao.disabled = true;
    try { await banco(nome, corpo); editando = false; await lerAparelhos(); $('#sem-aparelhos').textContent = feito; }
    catch (falha) { await tratar(falha, $('#erro-aparelhos')); }
    botao.disabled = false;
  }
  function desenharAparelhos(aparelhos) {
    $('#sem-aparelhos').textContent = aparelhos.length === 1 ? 'Só este aparelho está conectado.' : `${aparelhos.length} aparelhos conectados.`;
    $('#conectados').replaceChildren(...aparelhos.map((a) => {
      const [sistema, ...resto] = a.tipo.split(' · '), titulo = a.nome || sistema || 'Aparelho';
      const li = el('li'), botao = (textContent, acao) => { const b = el('button', { type: 'button', className: 'ghost', textContent }); b.setAttribute('aria-label', `${textContent}: ${titulo}`); b.addEventListener('click', () => acao(b)); return b; };
      li.append(
        el('div', {}, el('strong', { textContent: titulo }), el('span', { textContent: (a.nome ? [sistema, ...resto] : resto).join(', ') }),
          el('span', { textContent: a.este ? 'Este aparelho, em uso agora' : `Último uso: ${quando(a.visto)}` }),
          el('span', { textContent: `Entrou ${quando(a.entrou)}. Notificações ${a.avisos ? 'ativas' : 'desativadas'}.` })),
        el('div', { className: 'acoes' }, botao('Renomear', () => renomear(li, a, titulo)), a.este ? null : botao('Desconectar', (b) => {
          if (confirm(`Desconectar "${titulo}"? Para usar o aplicativo nele de novo, será preciso a senha e o código.`)) mudarAparelho(b, 'conversas_sessao_encerrar', { p_aparelho: a.id }, `"${titulo}" foi desconectado.`);
        })));
      return li;
    }));
  }
  function renomear(li, a, titulo) {
    editando = true;
    $('#conectados').querySelectorAll('button').forEach((b) => { b.disabled = true; });
    const campo = el('input', { value: a.nome, maxLength: 40, placeholder: 'Ex.: Meu celular' }), salvar = el('button', { className: 'btn', textContent: 'Salvar' }), cancelar = el('button', { type: 'button', className: 'ghost', textContent: 'Cancelar' });
    campo.setAttribute('aria-label', `Nome de ${titulo}`);
    const form = el('form', {}, campo, salvar, cancelar);
    form.addEventListener('submit', (evento) => { evento.preventDefault(); mudarAparelho(salvar, 'conversas_sessao_nomear', { p_aparelho: a.id, p_nome: campo.value.trim() }, 'Nome salvo.'); });
    cancelar.addEventListener('click', () => { editando = false; lerAparelhos(); });
    li.replaceChildren(form);
    campo.focus();
  }
  $('#abrir-aparelhos').addEventListener('click', () => abrir('aparelhos'));
  $('#fechar-aparelhos').addEventListener('click', fechar);

  // ---------- Instalação e notificações ----------
  const DISPENSADO = 'md_conversas_convite';
  const instalado = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const iphone = /iphone|ipad/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  let instalar = null;
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); instalar = e; convidar(); });
  addEventListener('appinstalled', () => { instalar = null; convidar(); });

  const podeAvisar = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const prazo = (promessa, ms, texto) => Promise.race([promessa, new Promise((_, nao) => setTimeout(() => nao(new Error(texto)), ms))]);
  let avisosAtivos = false; // só vira true depois que o servidor guarda este aparelho

  /** Cadastra este aparelho no servidor e devolve o endereço de entrega. */
  async function inscrever() {
    await navigator.serviceWorker.register('/conversas/sw.js', { scope: '/conversas/' });
    const registro = await prazo(navigator.serviceWorker.ready, 15000, 'O aplicativo não terminou de carregar. Feche, abra de novo e tente outra vez.');
    let i = await registro.pushManager.getSubscription();
    if (!i) {
      const { chave } = await comSessao('/functions/v1/conversas/chave', { corpo: {} });
      const bytes = Uint8Array.from(atob(chave.replace(/-/g, '+').replace(/_/g, '/')), (x) => x.charCodeAt(0));
      try { i = await prazo(registro.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes }), 30000, 'o navegador não respondeu'); }
      catch (falha) { throw new Error(`O navegador não conseguiu ativar as notificações (${falha.message}).`); }
    }
    const { endpoint, keys } = i.toJSON();
    await banco('conversas_aparelho', { p_endpoint: endpoint, p_p256dh: keys.p256dh, p_auth: keys.auth });
    avisosAtivos = true;
    endereco = endpoint;
    presenca().catch(() => null);
    return endpoint;
  }
  const LIBERAR = iphone ? 'Abra Ajustes, Notificações, Conversas e permita.'
    : instalado() ? 'Segure o ícone do app na tela inicial, toque em Informações do app, depois em Notificações, e permita. Se o app não aparecer assim, abra o Chrome, Configurações, Configurações do site, Notificações, e libere marcadireta.com.br.'
      : 'Toque no ícone ao lado do endereço do site, depois em Permissões, e permita as notificações.';
  async function ativar() {
    const resposta = await Notification.requestPermission();
    if (resposta === 'granted') return inscrever();
    throw new Error(resposta === 'denied' ? `As notificações estão bloqueadas. ${LIBERAR}` : 'A permissão não foi dada. Toque de novo e escolha Permitir.');
  }

  // Painel sempre disponível: mostra o estado real, o motivo de uma falha e permite testar
  function mostrarAvisos(mensagem = '') {
    const acao = $('#avisos-acao'), ajuda = $('#avisos-ajuda');
    const estado = !podeAvisar() ? (iphone && !instalado() ? 'No iPhone, as notificações só funcionam pelo ícone instalado na tela inicial.' : 'Este navegador não oferece notificações.')
      : Notification.permission === 'denied' ? `As notificações estão bloqueadas. ${LIBERAR}`
        : avisosAtivos ? 'As notificações estão ativas neste aparelho.' : 'As notificações ainda não estão ativas neste aparelho.';
    $('#avisos-estado').textContent = estado;
    ajuda.textContent = mensagem === estado ? '' : mensagem;
    ajuda.hidden = !ajuda.textContent;
    acao.hidden = !podeAvisar() || Notification.permission === 'denied';
    acao.textContent = avisosAtivos ? 'Enviar teste' : 'Ativar notificações';
  }
  $('#sino').addEventListener('click', () => {
    const abrirPainel = $('#painel-avisos').hidden;
    $('#painel-avisos').hidden = !abrirPainel;
    $('#sino').setAttribute('aria-expanded', String(abrirPainel));
    mostrarAvisos();
    convidar();
  });
  $('#avisos-fechar').addEventListener('click', () => $('#sino').click());
  $('#avisos-acao').addEventListener('click', async () => {
    const acao = $('#avisos-acao'), testar = avisosAtivos;
    acao.disabled = true;
    let mensagem = '';
    try {
      const endereco = testar ? await inscrever() : await ativar();
      await comSessao('/functions/v1/conversas/testar', { corpo: { endereco } });
      mensagem = `Teste enviado. Se não aparecer em um minuto, confira se o celular não está em Não perturbe. ${LIBERAR}`;
    } catch (falha) {
      if (falha.status === 401 || falha.status === 403) { acao.disabled = false; return tratar(falha, $('#avisos-ajuda')); }
      mensagem = falha.message;
    }
    acao.disabled = false;
    mostrarAvisos(mensagem);
  });

  function convidar() {
    const caixa = $('#convite'), botao = $('#aceitar');
    let texto = '', rotulo = '', acao = null;
    if (sessionStorage.getItem(DISPENSADO) || !$('#painel-avisos').hidden) { caixa.hidden = true; return; }
    if (!instalado() && instalar) {
      texto = 'Instale para abrir as conversas direto da tela inicial.'; rotulo = 'Instalar';
      acao = async () => { const e = instalar; instalar = null; await e.prompt(); await e.userChoice; };
    } else if (!instalado() && iphone) texto = 'Para instalar no iPhone, abra esta página no Safari, toque em Compartilhar e depois em "Adicionar à Tela de Início". As notificações só funcionam pelo ícone instalado.';
    else if (podeAvisar() && !avisosAtivos) { texto = 'Receba uma notificação quando alguém precisar de você.'; rotulo = 'Ver notificações'; acao = async () => $('#sino').click(); }
    caixa.hidden = !texto;
    caixa.querySelector('p').textContent = texto;
    botao.hidden = !acao;
    botao.textContent = rotulo;
    botao.onclick = async () => {
      botao.disabled = true;
      try { await acao(); convidar(); } catch { caixa.querySelector('p').textContent = 'Não foi possível concluir. Tente de novo.'; } finally { botao.disabled = false; }
    };
  }
  $('#dispensar').addEventListener('click', () => { sessionStorage.setItem(DISPENSADO, '1'); convidar(); });

  if ('serviceWorker' in navigator && !DEMO) {
    navigator.serviceWorker.register('/conversas/sw.js', { scope: '/conversas/' }).catch(() => null);
    navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.abrir && !$('#app').hidden) { abrir(e.data.abrir); atualizar(); } });
  }
  // O teclado do iPhone cobre a página em vez de encolher; a altura acompanha a parte visível
  if (iphone && window.visualViewport) {
    const ajustar = () => { document.documentElement.style.setProperty('--altura', `${visualViewport.height}px`); scrollTo(0, 0); };
    visualViewport.addEventListener('resize', ajustar);
    ajustar();
  }

  function abrirApp() {
    mostrar('app');
    const id = doEndereco();
    if (id) trocar(id); else atualizar();
    // Renova a inscrição a cada abertura: o navegador pode trocar o endereço de entrega
    if (!DEMO && podeAvisar() && Notification.permission === 'granted') inscrever().catch(() => null).finally(() => { mostrarAvisos(); convidar(); });
    else convidar();
  }
  if (nivel() === 'aal2') abrirApp();
  else { guardar(null); mostrar('login'); }
})();
