// Minhas notas: imprimir as notas adicionadas neste fluxo (e, se quiser, antigas)
//
// "Para imprimir agora" = as notas que a pessoa adicionou desde a última lista. A lista fica
// guardada na conta (vale em qualquer aparelho com o mesmo e-mail) e NÃO some ao imprimir:
// só recomeça quando ela adiciona uma nota depois de imprimir ou toca em "Começar lista nova".
// "Notas antigas" = todas as outras notas dela, sem nada marcado: marca só o que quiser.
const imp = {
  filtro: 'lote',
  layout: 4,
  lote: { quantidade: 0, impresso: false },
  notas: [],
  selecionadas: new Set(),
  desmarcadas: new Set(), // notas da lista que a pessoa desmarcou de propósito
  abertas: new Set(),     // notas com "Ver detalhes" aberto
  campos: [],             // blocos extras da etiqueta (vazio = só a chave)
};

// ─── O que vai na etiqueta (padrão: só a chave de acesso) ───
const NOMES_CAMPOS = {
  fornecedor: 'fornecedor', destinatario: 'destinatário', produtos: 'produtos',
  valor: 'valor', protocolo: 'protocolo', observacao: 'observação',
};

function atualizarCampos() {
  imp.campos = $$('[data-campo]').filter(c => c.checked).map(c => c.dataset.campo);
  $('#resumo-campos').textContent = imp.campos.length
    ? `chave, nº, emissão + ${imp.campos.map(c => NOMES_CAMPOS[c]).join(', ')}`
    : 'chave, nº e emissão';
  try { localStorage.setItem('nf_campos', JSON.stringify(imp.campos)); } catch { /* sem armazenamento */ }
}

$$('[data-campo]').forEach(c => c.addEventListener('change', atualizarCampos));

async function carregar() {
  const params = new URLSearchParams();
  if (imp.filtro === 'lote') {
    params.set('lista', 'agora');
  } else {
    params.set('filtro', 'todas');
    const q = $('#busca').value.trim();
    if (q) params.set('q', q);
  }
  let r;
  try {
    r = await api(`/api/impressao/notas?${params}`);
  } catch (err) {
    if (err.status === 401 && !imp.tentouRecadastro && await recadastrar()) return carregar();
    if (err.status === 401 || err.status === 403) return semAcesso(err);
    aviso(err.message, 5000);
    return;
  }
  imp.notas = r.notas;
  imp.lote = r.lote;
  if (r.todas) $('#titulo-lista').textContent = 'Notas de todos (administrador)';
  // notas da lista que ainda não foram impressas entram marcadas (menos as que a pessoa desmarcou)
  if (imp.filtro === 'lote') {
    r.notas.forEach(n => { if (!n.etiqueta_impressa_em && !imp.desmarcadas.has(n.id)) imp.selecionadas.add(n.id); });
  }
  mostrarTela();
}

function mostrarTela() {
  desenhar();
  $('#carregando').classList.add('oculto');
  $('#impressao').classList.remove('oculto');
}

// O aparelho lembra quem é (cadastro feito antes) mas perdeu o login: refaz em silêncio
async function recadastrar() {
  imp.tentouRecadastro = true;
  try {
    const salvo = JSON.parse(localStorage.getItem('nf_usuario') || 'null');
    if (!salvo?.nome || !salvo?.email) return false;
    await api('/api/cadastro', { json: salvo });
    return true;
  } catch {
    return false;
  }
}

function semAcesso(err) {
  // Ainda não se cadastrou: vai para o cadastro (fica na tela de adicionar nota)
  if (err.status === 401) { location.replace('/nova'); return; }
  $('#carregando').classList.add('oculto');
  if (err.status === 403) {
    $('#sem-acesso-titulo').textContent = 'A impressão é feita pelo administrador';
    $('#sem-acesso-texto').textContent = 'Você pode continuar adicionando as notas fiscais normalmente.';
    $('#sem-acesso-botao').textContent = '➕ Adicionar nota fiscal';
    $('#sem-acesso-botao').href = '/nova';
  }
  $('#sem-acesso').classList.remove('oculto');
}

function desenhar() {
  const lote = imp.filtro === 'lote';
  $('#qtd-lote').textContent = imp.lote.quantidade ? `(${imp.lote.quantidade})` : '';
  $('#busca').classList.toggle('oculto', lote);
  $('#explica-filtro').innerHTML = lote
    ? (imp.lote.impresso
      ? '<span class="aviso ok" style="display:block;margin:0">✅ <b>Etiquetas impressas.</b> As notas continuam aqui. Se precisar, marque e gere o PDF de novo. As notas que você adicionar entram nesta mesma lista.</span>'
      : 'As notas que você adicionou. Continuam aqui depois de imprimir, até você começar uma lista nova.')
    : 'Todas as suas outras notas. <b>Marque só as que quiser imprimir.</b>';
  $('#lista-nova').classList.toggle('oculto', !lote || !imp.notas.length);

  if (!imp.notas.length) {
    $('#lista').innerHTML = lote
      ? '<div class="vazio-imp">Nenhuma nota para imprimir agora.<br><span class="pequeno">Toque em <b>➕ Adicionar nota fiscal</b>.</span></div>'
      : '<div class="vazio-imp">Nenhuma nota encontrada.</div>';
  } else {
    $('#lista').innerHTML = imp.notas.map(n => itemNota(n, lote)).join('');
  }
  $$('#lista input[type=checkbox]').forEach(cb => cb.addEventListener('change', () => {
    const id = Number(cb.dataset.id);
    if (cb.checked) { imp.selecionadas.add(id); imp.desmarcadas.delete(id); } else { imp.selecionadas.delete(id); imp.desmarcadas.add(id); }
    cb.closest('.nota-imp').classList.toggle('marcada', cb.checked);
    atualizarResumo();
  }));
  $$('#lista [data-detalhe]').forEach(b => b.addEventListener('click', () => {
    const id = Number(b.dataset.detalhe);
    if (imp.abertas.has(id)) imp.abertas.delete(id); else imp.abertas.add(id);
    const aberta = imp.abertas.has(id);
    b.closest('.nota-imp').querySelector('.detalhe').classList.toggle('oculto', !aberta);
    b.textContent = aberta ? '▲ Fechar registro' : '👁️ Ver registro';
  }));
  $('#linha-todas').classList.toggle('oculto', imp.notas.length < 2);
  atualizarResumo();
}

// Um item da lista: resumo sempre visível + detalhes completos ao tocar em "Ver detalhes"
function itemNota(n, lote) {
  const marcada = imp.selecionadas.has(n.id);
  const aberta = imp.abertas.has(n.id);
  const itens = Array.isArray(n.itens) ? n.itens : [];
  const resumo = [
    n.data_emissao ? `Emissão ${fmt.data(n.data_emissao)}` : '',
    n.valor_total != null ? `<b>${fmt.moeda(n.valor_total)}</b>` : '',
    itens.length ? `${itens.length} produto${itens.length > 1 ? 's' : ''}` : '',
  ].filter(Boolean).join(' · ');
  return `
    <div class="nota-imp ${marcada ? 'marcada' : ''}">
      <label class="linha-sel">
        <input type="checkbox" data-id="${n.id}" ${marcada ? 'checked' : ''}>
        <span class="info">
          <b>${escapar(fmt.tituloNota(n))}</b>
          <span>${escapar(n.emitente_nome || (n.emitente_cnpj ? `CNPJ ${fmt.cnpj(n.emitente_cnpj)}` : 'Fornecedor não identificado'))}</span>
          ${resumo ? `<span class="resumo">${resumo}</span>` : ''}
          ${itens.length ? `<span class="produtos">📦 ${escapar(itens.slice(0, 3).map(i => i.descricao).join(' · '))}${itens.length > 3 ? ` <i>+${itens.length - 3}</i>` : ''}</span>` : ''}
          <small>Registrada em ${fmt.data(n.created_at)}${n.criado_por_nome ? ` por ${escapar(n.criado_por_nome)}` : ''}
            ${n.etiqueta_impressa_em ? ` · <span class="selo ok">impressa ${fmt.data(n.etiqueta_impressa_em)}</span>` : lote ? '' : ' · <span class="selo atencao">não impressa</span>'}</small>
        </span>
        <span class="reg">${fmt.registro(n.id)}</span>
      </label>
      <div class="linha-mais">
        <button type="button" class="mais" data-detalhe="${n.id}">${aberta ? '▲ Fechar registro' : '👁️ Ver registro'}</button>
        ${pdfDaNota(n) ? `<a class="danfe-rapido" href="/f/${n.slug}/${pdfDaNota(n).id}" target="_blank" rel="noopener">📄 DANFE</a>` : ''}
      </div>
      <div class="detalhe ${aberta ? '' : 'oculto'}">${detalheNota(n, itens)}</div>
    </div>`;
}

const pdfDaNota = n => (Array.isArray(n.arquivos) ? n.arquivos.find(a => a.tipo === 'nota_pdf') : null);

function detalheNota(n, itens) {
  const arq = a => `/f/${n.slug}/${a.id}`;
  const arquivos = Array.isArray(n.arquivos) ? n.arquivos : [];
  const pdf = arquivos.find(a => a.tipo === 'nota_pdf');
  const xml = arquivos.find(a => a.tipo === 'nota_xml');
  const anexos = arquivos.filter(a => a.tipo === 'anexo');
  const dados = [
    ['Chave', n.chave ? `<span class="chave-txt">${fmt.chave(n.chave)}</span>` : ''],
    ['Fornecedor', escapar(n.emitente_nome || '')],
    ['CNPJ', escapar(fmt.cnpj(n.emitente_cnpj))],
    ['Emissão', fmt.data(n.data_emissao)],
    ['Valor total', n.valor_total != null ? `<b>${fmt.moeda(n.valor_total)}</b>` : ''],
    ['Destinatário', escapar([n.destinatario_nome, fmt.cnpj(n.destinatario_cnpj)].filter(Boolean).join(' · '))],
    ['Protocolo', escapar(n.protocolo || '')],
  ].filter(([, v]) => v);
  return `
    <dl class="dados">${dados.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
    ${itens.length ? `<h3>Produtos (${itens.length})</h3>
      <ul class="itens">${itens.map(i => `<li><b>${escapar(String(i.quantidade ?? '').replace('.', ','))} ${escapar(i.unidade || '')}</b>
        ${escapar(i.descricao)}${i.codigo ? ` <span class="suave pequeno">(${escapar(i.codigo)})</span>` : ''}</li>`).join('')}</ul>` : ''}
    ${n.comentario ? `<h3>Comentário</h3><p style="margin:0;white-space:pre-wrap">${escapar(n.comentario)}</p>` : ''}
    ${anexos.length ? `<h3>Fotos e anexos</h3><div class="galeria-mini">${anexos.map(a => /^image\//.test(a.mime) && a.mime !== 'image/heic'
      ? `<a href="${arq(a)}" target="_blank" rel="noopener"><img src="${arq(a)}" alt="" loading="lazy"></a>`
      : `<a class="anexo" href="${arq(a)}" target="_blank" rel="noopener">${a.mime.startsWith('video/') ? '🎬' : '📎'} ${escapar(a.nome || 'arquivo')}</a>`).join('')}</div>` : ''}
    <div class="acoes-detalhe">
      ${pdf ? `<a class="btn pequeno primario" href="${arq(pdf)}" target="_blank" rel="noopener">📄 Ver DANFE (PDF)</a>` : ''}
      ${xml ? `<a class="btn pequeno discreto" href="${arq(xml)}" download>🧾 XML</a>` : ''}
      <a class="btn pequeno discreto" href="/n/${n.slug}" target="_blank" rel="noopener">🔗 Abrir página do registro</a>
    </div>`;
}

// "1 · nota completa" imprime o DANFE: o seletor do que vai na etiqueta não se aplica
function mostrarModo() {
  const completa = imp.layout === 1;
  $('#campos-etiqueta').classList.toggle('oculto', completa);
  $('#explica-completa').classList.toggle('oculto', !completa);
}

function atualizarResumo() {
  const qtd = imp.selecionadas.size;
  const folhas = Math.ceil(qtd / imp.layout);
  $('#resumo-selecao').textContent = qtd
    ? `${qtd} nota${qtd > 1 ? 's' : ''} marcada${qtd > 1 ? 's' : ''} · ${folhas} folha${folhas > 1 ? 's' : ''} A4`
    : 'Nenhuma nota marcada';
  $('#btn-gerar').textContent = qtd ? `🖨️ Gerar PDF (${qtd})` : '🖨️ Gerar PDF';
  $('#btn-gerar').disabled = qtd === 0;
  const visiveis = imp.notas.map(n => n.id);
  const todas = visiveis.length > 0 && visiveis.every(id => imp.selecionadas.has(id));
  $('#marcar-todas').checked = todas;
  $('#txt-todas').textContent = todas ? `Desmarcar todas (${visiveis.length})` : `Marcar todas (${visiveis.length})`;
}

$('#marcar-todas').addEventListener('change', e => {
  for (const n of imp.notas) {
    if (e.target.checked) { imp.selecionadas.add(n.id); imp.desmarcadas.delete(n.id); } else { imp.selecionadas.delete(n.id); imp.desmarcadas.add(n.id); }
  }
  desenhar();
});

$$('.segmentos button').forEach(b => b.addEventListener('click', () => {
  $$('.segmentos button').forEach(x => x.classList.toggle('ativo', x === b));
  imp.filtro = b.dataset.filtro;
  carregar();
}));

let atraso;
$('#busca').addEventListener('input', () => {
  clearTimeout(atraso);
  atraso = setTimeout(carregar, 300);
});

$$('.tamanho').forEach(b => b.addEventListener('click', () => {
  $$('.tamanho').forEach(x => x.classList.toggle('ativo', x === b));
  imp.layout = Number(b.dataset.layout);
  try { localStorage.setItem('nf_layout', String(imp.layout)); } catch { /* sem armazenamento */ }
  mostrarModo();
  atualizarResumo();
}));

$('#btn-gerar').addEventListener('click', () => {
  const ids = [...imp.selecionadas].sort((a, b) => a - b);
  if (!ids.length) return;
  const params = new URLSearchParams({ ids: ids.join(','), layout: imp.layout, campos: imp.campos.join(',') });
  // Abre direto (síncrono ao toque) para o navegador não bloquear a nova aba;
  // no iPhone com o app instalado, prepara o PDF e mostra o botão Imprimir
  abrirArquivo(`/api/impressao/etiquetas.pdf?${params}`, 'etiquetas.pdf');
  // A lista continua na tela (marcada como impressa) para reimprimir se precisar
  $('#adicionada').classList.add('oculto');
  $('#pronto').classList.remove('oculto');
  window.scrollTo(0, 0);
  setTimeout(carregar, 1500);
});

// iPhone com o app instalado: o PDF não abre em outra aba, aparece o botão Imprimir
if (iPhoneInstalado()) {
  $('#pronto .aviso').innerHTML = '<b>✅ PDF gerado!</b> Toque em <b>🖨️ Imprimir</b> e escolha <b>Imprimir</b> (ou <b>Salvar em Arquivos</b>).<br>'
    + '<span class="pequeno">As notas continuam na lista, marcadas como impressas.</span>';
}

// Menu "＋ Adicionar" do topo: fecha ao tocar fora dele
document.addEventListener('click', e => {
  const menu = $('.menu-adicionar');
  if (menu?.open && !menu.contains(e.target)) menu.open = false;
});

// "Enviar foto da nota": escolhe as fotos aqui mesmo e a tela "Adicionar várias" já abre lendo.
// Vão pelo mesmo caminho das fotos do "Compartilhar" do Android
$$('[data-enviar-foto]').forEach(b => b.addEventListener('click', () => {
  $('.menu-adicionar').open = false;
  $('#fotos-notas').click();
}));
$('#fotos-notas').addEventListener('change', async e => {
  const fotos = [...e.target.files];
  e.target.value = '';
  if (!fotos.length) return;
  try {
    const cache = await caches.open('compartilhado');
    await Promise.all(fotos.map((f, i) => cache.put(`/compartilhado/${Date.now()}-${i}`,
      new Response(f, { headers: { 'Content-Type': f.type || 'image/jpeg', 'X-Nome': encodeURIComponent(f.name || 'foto.jpg') } }))));
    location.href = '/lote?compartilhado=1';
  } catch {
    location.href = '/lote'; // sem armazenamento: escolhe as fotos lá
  }
});

// "Começar lista nova": esvazia o "Para imprimir agora" (as notas vão para "Notas antigas")
$('#lista-nova').addEventListener('click', async () => {
  if (!imp.lote.impresso && !confirm('Tirar estas notas da lista? Elas continuam em "Notas antigas".')) return;
  await api('/api/impressao/lista-nova', { method: 'POST' }).catch(err => aviso(err.message, 5000));
  imp.selecionadas.clear();
  imp.desmarcadas.clear();
  $('#pronto').classList.add('oculto');
  $('#adicionada').classList.add('oculto');
  carregar();
});

// Veio do formulário: confirma a nota que acabou de entrar na lista
function receberNova() {
  const q = new URLSearchParams(location.search);
  if (!q.has('nova')) return;
  history.replaceState(null, '', '/');
  const ids = q.get('nova').split(',').map(Number).filter(Boolean);
  const repetidas = (q.get('repetida') || '').split(',').map(Number).filter(Boolean);
  const texto = ids.length > 1
    ? `✅ ${ids.length} notas adicionadas (${ids.map(fmt.registro).join(', ')}).`
    : `✅ Nota ${fmt.registro(ids[0])} adicionada. Adicione outra ou gere o PDF.`;
  const consulta = q.get('consulta');
  const MOTIVOS = {
    nao_encontrada: 'a SEFAZ não encontrou a nota por essa chave',
    erro_busca: 'a SEFAZ não respondeu a busca',
    demorou: 'a busca demorou demais',
    repetida: 'essa chave falhou há pouco; espere alguns minutos para tentar de novo',
    chave_invalida: 'a chave de acesso não foi aceita',
    api_key: 'a chave da API Meu Danfe é inválida (avise o administrador)',
    saldo: 'sem saldo na conta Meu Danfe (avise o administrador)',
    indisponivel: 'o serviço Meu Danfe está com problema agora',
    rede: 'sem conexão com o serviço Meu Danfe',
  };
  const avisoConsulta = consulta === 'ok'
    ? '<div class="aviso ok">📥 Nota completa encontrada pela chave: dados, produtos e DANFE (PDF) foram guardados.</div>'
    : consulta ? `<div class="aviso atencao">⚠️ <b>Não deu para buscar a nota completa</b> (${escapar(MOTIVOS[consulta] || 'falha na busca')}). A nota foi guardada só com o que foi enviado; para ter fornecedor e produtos, adicione também o PDF ou o XML dela.</div>` : '';
  $('#adicionada').innerHTML = `<div class="aviso ok" style="margin-top:12px">${texto}</div>${avisoConsulta}`
    + (repetidas.length ? `<div class="aviso atencao">⚠️ Esta nota fiscal já tinha sido registrada antes (${repetidas.map(fmt.registro).join(', ')}). Confira se não é repetida.</div>` : '');
  $('#adicionada').classList.remove('oculto');
}

// ─── Início ──────────────────────────────────────────
(async () => {
  try {
    const salvo = Number(localStorage.getItem('nf_layout'));
    if ([1, 4, 8, 16].includes(salvo)) {
      imp.layout = salvo;
      $$('.tamanho').forEach(x => x.classList.toggle('ativo', Number(x.dataset.layout) === salvo));
    }
  } catch { /* padrão: 4 */ }
  try {
    const salvos = JSON.parse(localStorage.getItem('nf_campos') || '[]');
    $$('[data-campo]').forEach(c => { c.checked = Array.isArray(salvos) && salvos.includes(c.dataset.campo); });
  } catch { /* padrão: só a chave */ }
  atualizarCampos();
  mostrarModo();
  try {
    const { usuario } = await api('/api/eu');
    if (usuario) {
      $('#quem').innerHTML = `Olá, <b>${escapar(usuario.nome.split(' ')[0])}</b><br><a href="/nova?trocar=1" class="pequeno">não é você?</a>`;
    } else if (!(await api('/api/admin/eu')).admin && !(await recadastrar())) {
      location.replace('/nova'); // primeira vez neste aparelho: cadastro
      return;
    }
  } catch { /* sem internet: tenta carregar mesmo assim */ }
  receberNova();
  carregar();
})();
