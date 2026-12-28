(async () => {
  'use strict';
  if (window.top !== window.self) return; // não abre dentro de outro site

  // Chave pública do projeto. Quem protege os dados é o banco, que exige a conta autorizada e o código do 2FA.
  const API = 'https://xsnubphqakjyhoaeoufc.supabase.co';
  const CHAVE = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhzbnVicGhxYWtqeWhvYWVvdWZjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTEzMTY5OTYsImV4cCI6MjEwNjg5Mjk5Nn0.3B3C-G6jaR3GR2vebyhAQ_S6SbAL5insFD-kpcw_rp0';
  const GUARDADO = 'md_painel';
  const LIMITE_PARADO = 12 * 60 * 60 * 1000;
  const INICIO_CONTADOR = '2026-12-28';
  if (location.hostname === 'localhost' && location.search.startsWith('?demo')) await import('/painel/demo-local.js');

  const $ = (seletor) => document.querySelector(seletor);
  // Tudo que vem do banco entra como texto, nunca como HTML: os dados dos leads são digitados por desconhecidos.
  const el = (tag, props = {}, ...filhos) => {
    const no = Object.assign(document.createElement(tag), props);
    no.append(...filhos.filter((f) => f !== null && f !== undefined));
    return no;
  };

  // ---------- Sessão ----------
  let sessao = null;
  try {
    const salva = JSON.parse(sessionStorage.getItem(GUARDADO));
    if (salva && Date.now() - salva.uso < LIMITE_PARADO) sessao = salva;
  } catch { /* sem sessão */ }
  const guardar = (nova) => {
    sessao = nova && { access: nova.access_token, refresh: nova.refresh_token, expira: Date.now() + nova.expires_in * 1000, uso: Date.now() };
    if (sessao) sessionStorage.setItem(GUARDADO, JSON.stringify(sessao));
    else sessionStorage.removeItem(GUARDADO);
  };
  const nivel = () => {
    try {
      return JSON.parse(atob(sessao.access.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).aal;
    } catch { return ''; }
  };

  async function chamar(caminho, { metodo = 'POST', corpo, token } = {}) {
    let resposta;
    try {
      resposta = await fetch(API + caminho, {
        method: metodo,
        headers: { apikey: CHAVE, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: corpo === undefined ? undefined : JSON.stringify(corpo),
      });
    } catch {
      throw Object.assign(new Error('Sem conexão. Tente de novo.'), { status: 0 });
    }
    const dados = await resposta.json().catch(() => null);
    if (!resposta.ok) {
      const mensagem = resposta.status === 429 ? 'Muitas tentativas. Espere alguns minutos.' : 'Não foi possível concluir. Tente de novo.';
      throw Object.assign(new Error(mensagem), { status: resposta.status, codigo: dados?.error_code || dados?.code });
    }
    return dados;
  }

  let renovacao = null;
  async function comSessao(caminho, opcoes = {}) {
    if (!sessao) throw Object.assign(new Error('Entre de novo.'), { status: 401 });
    if (sessao.expira - Date.now() < 60000) {
      // Uma renovação por vez: o token de renovação só vale uma vez
      renovacao ||= chamar('/auth/v1/token?grant_type=refresh_token', { corpo: { refresh_token: sessao.refresh } })
        .then(guardar, (erro) => { throw erro.status && erro.status !== 429 ? Object.assign(erro, { status: 401 }) : erro; })
        .finally(() => { renovacao = null; });
      await renovacao;
    }
    sessao.uso = Date.now();
    sessionStorage.setItem(GUARDADO, JSON.stringify(sessao));
    return chamar(caminho, { ...opcoes, token: sessao.access });
  }

  // ---------- Entrada ----------
  let fator = null;
  function mostrar(tela) {
    $('#entrada').hidden = tela === 'painel';
    $('#painel').hidden = tela !== 'painel';
    $('#form-login').hidden = tela !== 'login';
    $('#form-codigo').hidden = tela !== 'codigo';
    if (tela === 'login') $('#email').focus();
    if (tela === 'codigo') { $('#codigo').value = ''; $('#codigo').focus(); }
  }

  async function sair(aviso = '') {
    const token = sessao?.access;
    guardar(null);
    fator = null;
    $('#leads').replaceChildren();
    $('#senha').value = '';
    $('#segredo').textContent = '';
    $('#qr').removeAttribute('src');
    $('#form-login .erro').textContent = aviso;
    mostrar('login');
    if (token) await chamar('/auth/v1/logout?scope=local', { token }).catch(() => null);
  }
  document.querySelectorAll('[data-sair]').forEach((botao) => botao.addEventListener('click', () => sair()));

  async function pedirCodigo() {
    const usuario = await comSessao('/auth/v1/user', { metodo: 'GET' });
    const fatores = (usuario.factors || []).filter((f) => f.factor_type === 'totp');
    const verificado = fatores.find((f) => f.status === 'verified');
    $('#cadastro').hidden = Boolean(verificado);
    if (verificado) {
      fator = verificado.id;
      $('#titulo-codigo').textContent = 'Digite o código';
      $('#texto-codigo').textContent = 'Abra o aplicativo autenticador no celular e digite o código da Marca Direta.';
    } else {
      // Cadastro que ficou pela metade: remove para gerar um QR code novo
      for (const f of fatores) await comSessao(`/auth/v1/factors/${f.id}`, { metodo: 'DELETE' });
      const novo = await comSessao('/auth/v1/factors', { corpo: { factor_type: 'totp', friendly_name: 'Celular', issuer: 'Marca Direta' } });
      fator = novo.id;
      const qr = novo.totp.qr_code;
      $('#qr').src = qr.startsWith('data:') ? qr : `data:image/svg+xml;utf-8,${encodeURIComponent(qr)}`;
      $('#segredo').textContent = novo.totp.secret;
      $('#titulo-codigo').textContent = 'Ative o 2FA';
      $('#texto-codigo').textContent = 'No Google Authenticator ou Microsoft Authenticator, toque em adicionar conta e leia este QR code. Depois, digite o código que aparecer.';
    }
    mostrar('codigo');
  }

  const aoEnviar = (seletor, acao) => {
    const form = $(seletor);
    form.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      const botao = form.querySelector('.btn');
      const erro = form.querySelector('.erro');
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
    await pedirCodigo();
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
    $('#segredo').textContent = '';
    $('#qr').removeAttribute('src');
    await abrir();
  });

  // ---------- Formatação ----------
  const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const NOMES = { 'anuncio google': 'Anúncio do Google', 'busca google': 'Busca do Google', instagram: 'Instagram', facebook: 'Facebook', whatsapp: 'WhatsApp', direto: 'Direto', outro: 'Outro', 'outro site': 'Outro site', android: 'Android', iphone: 'iPhone', computador: 'Computador', '?': 'Sem DDD' };
  const RESULTADOS = { novo: 'Sem resultado', em_conversa: 'Em conversa', reuniao: 'Reunião marcada', fechou: 'Fechou', sumiu: 'Sumiu', sem_condicao: 'Sem condição de pagar', so_consulta_gratis: 'Só queria consulta grátis', nao_respondeu: 'Não respondeu' };
  const nome = (chave) => NOMES[chave] ?? chave;
  const numero = (n) => Number(n).toLocaleString('pt-BR');
  const reais = (n) => Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const partes = (iso) => iso.slice(0, 10).split('-').map(Number);
  const curta = (iso) => { const [, m, d] = partes(iso); return `${d}/${String(m).padStart(2, '0')}`; };
  const hoje = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

  // ---------- Painel ----------
  let periodo = 'mes';
  let atras = 0;
  let pedido = 0;
  let leads = [];

  async function buscar() {
    return comSessao('/rest/v1/rpc/painel_dados', { corpo: { periodo, atras } });
  }
  async function tratar(falha) {
    if (falha.status === 401) return sair('Sua sessão terminou. Entre de novo.');
    if (falha.status === 403) return sair('Esta conta não tem acesso ao painel.');
    $('#erro-geral').textContent = falha.message;
  }

  async function carregar() {
    const meu = ++pedido;
    $('#erro-geral').textContent = '';
    $('#conteudo').classList.add('carregando');
    document.querySelectorAll('[data-periodo]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.periodo === periodo)));
    try {
      const dados = await buscar();
      if (meu !== pedido) return true; // a pessoa já trocou de período
      desenhar(dados);
      leads = dados.leads;
      listar();
      return true;
    } catch (falha) {
      if (meu === pedido) await tratar(falha);
      return false;
    } finally {
      if (meu === pedido) $('#conteudo').classList.remove('carregando');
    }
  }

  async function abrir() {
    mostrar('painel');
    await carregar();
  }

  function desenhar(d) {
    const { atual, anterior } = d;
    const [ano, mes] = partes(atual.inicio);
    $('#rotulo').textContent = periodo === 'tudo' ? `Desde ${MESES[mes - 1]} de ${ano}`
      : periodo === 'mes' ? `${MESES[mes - 1]} de ${ano}` : `${curta(atual.inicio)} a ${curta(atual.fim)}`;
    $('#antes').hidden = $('#depois').hidden = periodo === 'tudo';
    $('#depois').disabled = atras === 0;

    const contou = atual.fim >= INICIO_CONTADOR;
    const parcial = contou && atual.inicio < INICIO_CONTADOR;
    const referencia = d.em_andamento ? 'no mesmo trecho anterior' : periodo === 'mes' ? 'no mês anterior' : 'na semana anterior';
    const comparar = (campo, formato = numero) => {
      if (!anterior) return '';
      const agora = Number(atual[campo]);
      const antes = Number(anterior[campo]);
      const pct = antes ? Math.round((100 * (agora - antes)) / antes) : null;
      return `${pct === null ? '' : `${pct > 0 ? '+' : ''}${pct}%, `}${formato(antes)} ${referencia}`;
    };
    const kpi = (rotulo, valor, nota) => el('div', { className: 'card kpi' }, el('span', { className: 'soft', textContent: rotulo }), el('b', { textContent: valor }), el('span', { className: 'soft', textContent: nota }));
    $('#kpis').replaceChildren(
      kpi('Páginas vistas', contou ? numero(atual.visitas) : 'Sem dados', parcial || !contou ? 'Contadas desde 28/12/2026' : anterior && anterior.inicio >= INICIO_CONTADOR ? comparar('visitas') : ''),
      kpi('Leads', numero(atual.leads), comparar('leads')),
      kpi('Fechamentos', numero(atual.fecharam), comparar('fecharam')),
      kpi('Receita', reais(atual.receita), comparar('receita', reais)),
    );

    colunas($('#graf-leads'), 'Leads recebidos', d.serie, 'leads', ['lead', 'leads']);
    colunas($('#graf-visitas'), 'Páginas vistas', d.serie, 'visitas', ['página vista', 'páginas vistas'], contou ? '' : 'O contador começou em 28/12/2026.');

    const f = atual.funil;
    const etapas = [['Abriram o formulário', f.abriram], ['Informaram a marca', f.marca], ['Informaram o ramo', f.ramo], ['Informaram o nome', f.nome], ['Enviaram', f.enviaram]];
    const base = Math.max(...etapas.map((e) => e[1]), 1);
    $('#funil').replaceChildren(el('h2', { textContent: 'Onde as pessoas param no formulário' }),
      el('p', { className: 'soft', textContent: f.abriram ? 'Porcentagem sobre quem abriu o formulário.' : 'Ninguém abriu o formulário neste período, ou ele é anterior ao contador.' }),
      el('div', { className: 'barras' }, ...etapas.map(([r, n]) => barra(r, n, base, f.abriram ? `${Math.round((100 * n) / f.abriram)}%` : ''))),
      el('p', { className: 'soft', style: 'margin-top:14px', textContent: `Foram direto ao WhatsApp, sem formulário: ${numero(f.whatsapp_direto)}` }));

    $('#visitas-perfil').replaceChildren(el('h2', { textContent: 'De onde vêm as visitas' }), grupo('Origem', atual.origem), grupo('Aparelho', atual.aparelho));

    $('#perfil').replaceChildren(...[['estado', 'Leads por estado', 'Pelo DDD do WhatsApp.'], ['aparelho', 'Leads por aparelho', 'De onde enviaram o formulário.'], ['origem', 'Leads por origem', 'Como chegaram ao site.']].map(([dimensao, titulo, nota]) => {
      const itens = d.perfil.filter((p) => p.dimensao === dimensao);
      const maior = Math.max(...itens.map((p) => p.leads), 1);
      return el('div', { className: 'card' }, el('h2', { textContent: titulo }), el('p', { className: 'soft', textContent: nota }),
        itens.length ? el('div', { className: 'barras' }, ...itens.map((p) => barra(nome(p.valor), p.leads, maior, p.fecharam ? `${p.fecharam} ${p.fecharam === 1 ? 'fechou' : 'fecharam'}, ${reais(p.receita)}` : '')))
          : el('p', { className: 'soft', style: 'margin-top:14px', textContent: 'Nenhum lead neste período.' }));
    }));
  }

  function barra(rotulo, valor, maior, nota) {
    const preenchida = el('i');
    preenchida.style.width = `${(100 * valor) / maior}%`;
    return el('div', { className: 'barra' },
      el('div', { className: 'txt' }, el('span', { textContent: rotulo }), el('b', {}, numero(valor), nota ? el('span', { textContent: ` · ${nota}` }) : null)),
      el('div', { className: 'trilho' }, preenchida));
  }
  function grupo(titulo, contagem) {
    const itens = Object.entries(contagem).sort((a, b) => b[1] - a[1]);
    const total = itens.reduce((s, [, n]) => s + n, 0);
    return el('div', { style: 'margin-top:12px' }, el('p', { className: 'soft', textContent: total ? titulo : `${titulo}: sem dados neste período` }),
      el('div', { className: 'barras', style: 'margin-top:6px' }, ...itens.map(([k, n]) => barra(nome(k), n, itens[0][1], `${Math.round((100 * n) / total)}%`))));
  }

  const dica = $('#dica');
  function colunas(alvo, titulo, serie, campo, unidade, aviso = '') {
    const mensal = periodo === 'tudo';
    const rotulo = (dia) => { const [ano, m] = partes(dia); return mensal ? `${MESES[m - 1].slice(0, 3)}/${String(ano).slice(2)}` : curta(dia); };
    const maior = Math.max(...serie.map((s) => s[campo]));
    const passos = [1, 2, 5].flatMap((n) => [0, 1, 2, 3, 4, 5].map((e) => n * 10 ** e)).sort((a, b) => a - b);
    const passo = passos.find((p) => p * 3 >= maior) || maior;
    const topo = Math.max(passo * Math.ceil(maior / passo), passo);
    const cada = Math.ceil(serie.length / 7);
    const destaque = serie.findIndex((s) => s[campo] === maior);
    const plot = el('div', { className: 'plot' });
    for (let v = passo; v <= topo; v += passo) {
      const linha = el('div', { className: 'grade' }, el('span', { textContent: numero(v) }));
      linha.style.bottom = `${(100 * v) / topo}%`;
      plot.append(linha);
    }
    plot.append(el('div', { className: 'colunas' }, ...serie.map((s, i) => {
      const forma = el('i');
      forma.style.height = `${(100 * s[campo]) / topo}%`;
      const col = el('div', { className: 'col' }, s[campo] && (serie.length <= 7 || i === destaque) ? el('small', { textContent: numero(s[campo]) }) : null, forma);
      col.addEventListener('pointermove', (e) => {
        dica.replaceChildren(el('b', { textContent: numero(s[campo]) }), ` ${unidade[s[campo] === 1 ? 0 : 1]} · ${rotulo(s.dia)}`);
        dica.hidden = false;
        dica.style.left = `${Math.max(8, Math.min(e.clientX + 12, innerWidth - dica.offsetWidth - 8))}px`;
        dica.style.top = `${e.clientY - 42}px`;
      });
      col.addEventListener('pointerleave', () => { dica.hidden = true; });
      return col;
    })));
    const linhas = serie.map((s) => el('tr', {}, el('td', { textContent: rotulo(s.dia) }), el('td', { textContent: numero(s[campo]) })));
    alvo.replaceChildren(el('h2', { textContent: titulo }), el('p', { className: 'soft', textContent: aviso || (mensal ? 'Por mês' : 'Por dia') }), plot,
      el('div', { className: 'eixo', ariaHidden: 'true' }, ...serie.map((s, i) => el('span', { textContent: i % cada === 0 ? rotulo(s.dia) : '' }))),
      el('details', {}, el('summary', { textContent: 'Ver em tabela' }), el('table', {}, el('thead', {}, el('tr', {}, el('th', { textContent: mensal ? 'Mês' : 'Dia' }), el('th', { textContent: titulo }))), el('tbody', {}, ...linhas))));
  }
  addEventListener('scroll', () => { dica.hidden = true; }, { passive: true });

  // ---------- Leads ----------
  $('#filtro').append(el('option', { value: '', textContent: 'Todos' }), ...Object.entries(RESULTADOS).map(([value, textContent]) => el('option', { value, textContent })));

  function listar() {
    const resultado = $('#filtro').value;
    const termo = $('#busca').value.trim().toLowerCase();
    const visiveis = leads.filter((l) => (!resultado || l.resultado === resultado) && (!termo || [l.marca, l.nome, l.codigo].some((t) => (t || '').toLowerCase().includes(termo))));
    contar(visiveis.length);
    $('#leads').replaceChildren(...(visiveis.length ? visiveis.map(linhaLead) : [el('p', { className: 'soft', style: 'padding:14px 0', textContent: 'Nenhum lead encontrado.' })]));
  }
  function contar(visiveis) {
    const faltam = leads.filter((l) => l.resultado === 'novo').length;
    $('#contagem').textContent = `Mostrando ${visiveis} de ${leads.length}. Sem resultado marcado: ${faltam}.`;
  }

  function linhaLead(lead) {
    const digitos = (lead.whatsapp || '').replace(/\D/g, '');
    const quando = `${curta(lead.data)} às ${lead.data.slice(11, 16)}`;
    const risco = lead.risco ? `INPI: risco ${lead.risco}` : 'INPI: sem consulta';
    const resultado = el('select', {}, ...Object.entries(RESULTADOS).map(([value, textContent]) => el('option', { value, textContent, selected: value === lead.resultado })));
    const valor = el('input', { inputMode: 'decimal', placeholder: '990,00', value: lead.valor === null ? '' : Number(lead.valor).toFixed(2).replace('.', ',') });
    const data = el('input', { type: 'date', min: '2026-01-01', max: hoje(), value: lead.data_resultado || hoje() });
    const campoValor = el('label', {}, 'Valor (R$)', valor);
    const campoData = el('label', {}, 'Data da venda', data);
    const aviso = el('p', { className: 'aviso', role: 'status' });
    const salvar = el('button', { className: 'btn', textContent: 'Salvar', disabled: true });
    const ajustar = () => { campoValor.hidden = campoData.hidden = resultado.value !== 'fechou'; };
    ajustar();
    const form = el('form', { noValidate: true }, el('label', {}, 'Resultado', resultado), campoValor, campoData, salvar, aviso);
    form.addEventListener('input', () => { ajustar(); salvar.disabled = false; aviso.textContent = ''; });
    form.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      const erro = (texto) => { aviso.className = 'aviso erro'; aviso.textContent = texto; };
      const fechou = resultado.value === 'fechou';
      const texto = valor.value.replace(/[^\d.,]/g, '');
      // 1.188,00 e 1188.00 viram o mesmo número
      const preco = Number(texto.includes(',') ? texto.replace(/\./g, '').replace(',', '.') : texto.replace(/\.(?=\d{3}(\D|$))/g, ''));
      if (fechou && (!texto || !(preco >= 0) || preco > 1000000)) return erro('Informe o valor da venda, por exemplo 990,00. Se foi grátis, digite 0.');
      if (fechou && (!data.value || data.value < '2026-01-01' || data.value > hoje())) return erro('Informe a data da venda, até hoje.');
      salvar.disabled = true;
      const novo = { resultado: resultado.value, valor: fechou ? preco : null, data_resultado: fechou ? data.value : null };
      try {
        await comSessao('/rest/v1/rpc/painel_marcar', { corpo: { lead: lead.id, resultado: novo.resultado, valor: novo.valor, data: novo.data_resultado } });
      } catch (falha) {
        salvar.disabled = false;
        if (falha.status === 401 || falha.status === 403) return tratar(falha);
        return erro(falha.message);
      }
      Object.assign(lead, novo);
      aviso.className = 'aviso';
      aviso.textContent = 'Salvo.';
      contar($('#leads').children.length);
      // Atualiza os números sem redesenhar a lista, para não perder o que estiver sendo editado
      const meu = ++pedido;
      try { const dados = await buscar(); if (meu === pedido) desenhar(dados); } catch { /* os números atualizam na próxima carga */ }
    });
    return el('div', { className: 'lead' },
      el('div', {}, el('strong', { textContent: lead.marca || 'Sem marca' }), el('p', { className: 'soft', textContent: `${lead.ramo || ''}` }), el('p', { className: 'soft', textContent: `${quando}${lead.codigo ? ` · ${lead.codigo}` : ''}` })),
      el('div', {}, el('span', { textContent: lead.nome || '' }),
        el('p', {}, digitos.length >= 10 ? el('a', { href: `https://wa.me/55${digitos}`, target: '_blank', rel: 'noopener noreferrer', textContent: lead.whatsapp }) : lead.whatsapp || ''),
        el('p', { className: 'soft', textContent: lead.email || '' }), el('p', { className: 'soft', textContent: `${nome(lead.estado)} · ${nome(lead.aparelho)} · ${nome(lead.origem)}` }), el('p', { className: 'soft', textContent: risco })),
      form);
  }

  $('#filtro').addEventListener('change', listar);
  $('#busca').addEventListener('input', listar);
  document.querySelectorAll('[data-periodo]').forEach((botao) => botao.addEventListener('click', () => { periodo = botao.dataset.periodo; atras = 0; carregar(); }));
  $('#antes').addEventListener('click', () => { atras += 1; carregar(); });
  $('#depois').addEventListener('click', () => { atras = Math.max(0, atras - 1); carregar(); });

  if (sessao && nivel() === 'aal2') await abrir();
  else { guardar(null); mostrar('login'); }
})();
