// Adicionar várias notas: fotos (galeria ou câmera) e leitura em sequência. Cada documento passa
// pelas etapas Foto → Chave → Registro → Nota completa, uma de cada vez, e mostra onde está.
const lote = { itens: [], seq: 0, lendo: false, enviando: false };

// Em que etapa cada estado está: [foto, chave, registro, nota completa]
const ETAPAS = ['Foto', 'Chave', 'Registro', 'Nota completa'];
const TRILHA = {
  fila: ['feito', '', '', ''],
  lendo: ['feito', 'ativo', '', ''],
  sem_chave: ['feito', 'falha', '', ''],
  escolher: ['feito', 'aviso', '', ''], // chave deduzida: a pessoa confirma
  conferir: ['feito', 'feito', '', ''],
  conferindo: ['feito', 'feito', 'ativo', ''],
  repetida: ['feito', 'feito', 'aviso', ''],
  trazida: ['feito', 'feito', 'feito', 'feito'], // já existia: voltou para a lista de impressão
  registrando: ['feito', 'feito', 'ativo', 'ativo'],
  erro: ['feito', 'feito', 'falha', ''],
  parcial: ['feito', 'feito', 'feito', 'aviso'],
  pronta: ['feito', 'feito', 'feito', 'feito'],
};
// Grupo de cada estado (para o resumo e a fita de cima)
const GRUPO = {
  fila: 'andamento', lendo: 'andamento', conferir: 'andamento', conferindo: 'andamento', registrando: 'andamento',
  sem_chave: 'atencao', escolher: 'atencao', erro: 'atencao',
  repetida: 'ignorada', parcial: 'pronta', pronta: 'pronta', trazida: 'pronta',
};
const SELO = {
  fila: 'Na fila', lendo: 'Lendo', conferir: 'Na fila', conferindo: 'Conferindo', registrando: 'Registrando',
  sem_chave: 'Sem chave', escolher: 'Confirme', erro: 'Falhou', repetida: 'Repetida',
  parcial: 'Registrada', pronta: 'Pronta', trazida: 'Na lista',
};
const CONCLUIDAS = ['pronta', 'parcial', 'trazida', 'repetida'];
const MOTIVOS = {
  nao_encontrada: 'a SEFAZ não encontrou a nota',
  erro_busca: 'a SEFAZ não respondeu',
  demorou: 'a busca demorou demais',
  repetida: 'essa chave falhou há pouco',
  saldo: 'sem saldo no Meu Danfe',
  api_key: 'chave da API inválida',
  indisponivel: 'serviço de busca com problema',
  rede: 'sem conexão com o serviço de busca',
};

// ─── Entradas ────────────────────────────────────────
function adicionarFotos(arquivos) {
  for (const arquivo of arquivos) {
    if (!arquivo.type.startsWith('image/')) continue;
    novoItem({ arquivo, estado: 'fila', nome: `Foto ${lote.seq + 1}` });
  }
  lerProximaFoto();
}

function adicionarLida(chave, fotoPromessa) {
  const item = novoItem({ chave, estado: 'conferir', nome: `Leitura ${lote.seq + 1}` });
  fotoPromessa?.then(foto => {
    if (!foto) return;
    item.arquivo = foto;
    mostrarItem(item);
  });
  enviarProximo();
}

function novoItem(dados) {
  const item = { id: ++lote.seq, texto: '', ...dados };
  lote.itens.push(item);
  mostrarItem(item);
  return item;
}

function mudar(item, estado, texto = '') {
  item.estado = estado;
  item.texto = texto;
  mostrarItem(item);
}

// ─── Leitura das fotos (uma de cada vez: a leitura dos números pesa no celular) ─
async function lerProximaFoto() {
  if (lote.lendo) return;
  const item = lote.itens.find(i => i.estado === 'fila');
  if (!item) return;
  lote.lendo = true;
  mudar(item, 'lendo', 'Procurando o QR code ou o código de barras…');
  try {
    const { chave, possiveis } = await lerNotaDaFoto(item.arquivo, texto => { item.texto = texto; mostrarItem(item); });
    if (chave) {
      item.chave = chave;
      mudar(item, 'conferir', 'Chave encontrada. Na fila para registrar.');
      enviarProximo();
    } else if (possiveis.length) {
      item.possiveis = possiveis;
      mudar(item, 'escolher');
    } else {
      mudar(item, 'sem_chave', 'Não encontrei a chave nesta foto. Digite os números ou tire uma foto mais de perto.');
    }
  } catch (err) {
    console.warn('Leitura da foto:', err);
    mudar(item, 'sem_chave', 'Não foi possível ler esta foto. Digite os números da chave.');
  } finally {
    lote.lendo = false;
    lerProximaFoto();
  }
}

// ─── Conferência e registro (um de cada vez) ─────────
async function enviarProximo() {
  if (lote.enviando) return;
  const item = lote.itens.find(i => i.estado === 'conferir');
  if (!item) return;
  lote.enviando = true;
  try {
    // mesma nota duas vezes neste lote: registra só a primeira
    const antes = lote.itens.find(i => i !== item && i.chave === item.chave && i.id < item.id && i.estado !== 'repetida');
    if (antes) {
      mudar(item, 'repetida', `Mesma nota de "${antes.nome}". Não vai ser registrada de novo.`);
      return;
    }
    if (!item.forcar) {
      mudar(item, 'conferindo', 'Conferindo se a nota já está registrada…');
      const r = await api(`/api/chave/${item.chave}`);
      if (r.registros_anteriores?.length) {
        // já existe: não registra de novo, só traz de volta para "Para imprimir agora"
        const t = await api('/api/impressao/trazer', { json: { chave: item.chave } });
        item.resultado = t;
        const quando = `${fmt.registro(t.id)}, em ${fmt.data(t.created_at)}${t.criado_por_nome ? ` por ${t.criado_por_nome}` : ''}`;
        mudar(item, 'trazida', t.ja_estava
          ? `Já estava registrada (${quando}) e já está na sua lista de impressão.`
          : `Já estava registrada (${quando}). Voltou para a sua lista de impressão.`);
        return;
      }
    }
    await registrar(item);
  } catch (err) {
    if (err.status === 401) return irParaCadastro();
    mudar(item, 'erro', err.message || 'Não foi possível registrar. Verifique a internet.');
  } finally {
    lote.enviando = false;
    enviarProximo();
  }
}

async function registrar(item) {
  mudar(item, 'registrando', 'Registrando e buscando a nota completa…');
  const form = new FormData();
  form.append('chave', item.chave);
  form.append('uma_nota', '1');
  form.append('comentario', '');
  if (item.arquivo) {
    const foto = await reduzirFoto(item.arquivo).catch(() => null);
    if (foto) form.append('anexos', foto, `etiqueta-${item.chave.slice(25, 34)}.jpg`);
  }
  const r = await api('/api/notas', { method: 'POST', body: form });
  const nota = r.notas[0];
  item.resultado = nota;
  const c = nota.consulta || {};
  if (c.status === 'completa' || c.status === 'ja_completa') {
    mudar(item, 'pronta', 'Nota completa: dados, produtos e DANFE guardados.');
  } else if (c.status === 'falhou') {
    mudar(item, 'parcial', `Registrada só com a chave: ${MOTIVOS[c.codigo] || 'a busca da nota completa falhou'}.`);
  } else {
    mudar(item, 'pronta', c.status === 'sem_chave_nfe' ? 'Registrada pela chave (NFC-e).' : 'Registrada.');
  }
}

// Foto que vai junto da nota: no máximo 2000 px (a leitura já foi feita na original)
function reduzirFoto(arquivo) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(arquivo);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const f = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * f);
      c.height = Math.round(img.naturalHeight * f);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      c.toBlob(b => (b ? resolve(b) : reject(new Error('sem foto'))), 'image/jpeg', 0.85);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('foto ilegível')); };
    img.src = url;
  });
}

// ─── Tela ────────────────────────────────────────────
// Chave em grupos de 4, com o nº da nota (posições 26 a 34) em destaque
function chaveDestacada(c) {
  let html = '';
  for (let i = 0; i < c.length; i++) {
    if (i && i % 4 === 0) html += ' ';
    html += i >= 25 && i <= 33 ? `<b>${c[i]}</b>` : c[i];
  }
  return html;
}

function mostrarItem(item) {
  let li = document.getElementById(`doc-${item.id}`);
  if (!li) {
    li = document.createElement('li');
    li.id = `doc-${item.id}`;
    li.className = 'doc';
    li.innerHTML = `
      <div class="doc-foto"></div>
      <div class="doc-corpo">
        <div class="doc-cab"><span class="doc-nome"></span><span class="doc-selo"></span></div>
        <p class="doc-chave"></p>
        <ol class="etapas">${ETAPAS.map(e => `<li><i></i><span>${e}</span></li>`).join('')}</ol>
        <p class="doc-texto"></p>
        <div class="doc-acoes"></div>
      </div>`;
    $('#documentos').prepend(li);
  }
  li.dataset.estado = item.estado;
  li.dataset.grupo = GRUPO[item.estado];

  const foto = $('.doc-foto', li);
  if (item.arquivo && !item.miniatura) {
    item.miniatura = URL.createObjectURL(item.arquivo);
    foto.innerHTML = `<img src="${item.miniatura}" alt="">`;
  } else if (!item.arquivo && !foto.innerHTML) {
    foto.innerHTML = '<span aria-hidden="true">▦</span>';
  }

  $('.doc-nome', li).textContent = item.nome;
  $('.doc-selo', li).textContent = SELO[item.estado];
  $('.doc-chave', li).innerHTML = item.chave ? chaveDestacada(item.chave) : '<span class="suave">chave ainda não lida</span>';
  $$('.etapas li', li).forEach((e, i) => { e.className = TRILHA[item.estado][i] && `e-${TRILHA[item.estado][i]}`; });

  const n = item.resultado?.nota;
  $('.doc-texto', li).innerHTML = n && GRUPO[item.estado] === 'pronta'
    ? `<b>${escapar(n.emitente_nome || 'Fornecedor não identificado')}</b> · NF ${escapar(fmt.numero(n.numero))}`
      + `${n.itens?.length ? ` · ${n.itens.length} produto${n.itens.length > 1 ? 's' : ''}` : ''}<br><span>${escapar(item.texto)}</span>`
    : escapar(item.texto);

  if (item.estado === 'escolher') $('.doc-texto', li).innerHTML = textoPossiveis(item.possiveis);
  $('.doc-acoes', li).innerHTML = acoes(item);
  if (item.estado === 'escolher') {
    mostrarPossiveis($('.possiveis', li), item.possiveis, chave => {
      item.chave = chave;
      mudar(item, 'conferir', 'Chave confirmada. Na fila para registrar.');
      enviarProximo();
    });
  }
  atualizarResumo();
}

function acoes(item) {
  const remover = `<button class="btn pequeno discreto" type="button" data-acao="remover" data-id="${item.id}">Remover</button>`;
  switch (item.estado) {
    case 'escolher':
    case 'sem_chave':
      return `${item.estado === 'escolher' ? `<div class="possiveis"></div>
        <a class="btn pequeno discreto" href="${item.miniatura}" target="_blank">Ver a foto</a>` : ''}<form class="digitar" data-id="${item.id}">
          <input type="text" inputmode="numeric" autocomplete="off" placeholder="44 números da chave" aria-label="Chave de acesso">
          <button class="btn pequeno primario" type="submit">Usar esta chave</button>
        </form>${remover}`;
    case 'trazida':
      return `${item.resultado?.slug ? `<a class="btn pequeno discreto" href="/n/${item.resultado.slug}" target="_blank" rel="noopener">Ver registro</a>` : ''}`
        + `<button class="btn pequeno discreto" type="button" data-acao="forcar" data-id="${item.id}">Registrar de novo</button>`;
    case 'erro':
      return `<button class="btn pequeno" type="button" data-acao="tentar" data-id="${item.id}">Tentar de novo</button>${remover}`;
    case 'repetida':
    case 'fila':
      return remover;
    case 'pronta':
    case 'parcial':
      return item.resultado?.slug ? `<a class="btn pequeno discreto" href="/n/${item.resultado.slug}" target="_blank" rel="noopener">Ver registro</a>` : '';
    default:
      return '';
  }
}

function atualizarResumo() {
  const ativos = lote.itens.filter(i => GRUPO[i.estado] !== 'ignorada');
  const conta = g => lote.itens.filter(i => GRUPO[i.estado] === g).length;
  const prontas = conta('pronta'), atencao = conta('atencao'), andamento = conta('andamento');
  $('#painel').classList.toggle('oculto', !lote.itens.length);
  $('#resumo-titulo').textContent = `${prontas} de ${ativos.length} pronta${ativos.length === 1 ? '' : 's'}`;
  $('#resumo-detalhe').textContent = [
    andamento ? `${andamento} em andamento` : '',
    atencao ? `${atencao} precisa${atencao > 1 ? 'm' : ''} de atenção` : '',
    conta('ignorada') ? `${conta('ignorada')} repetida${conta('ignorada') > 1 ? 's' : ''}` : '',
  ].filter(Boolean).join(' · ') || (prontas ? 'Tudo certo.' : '');
  $('#fita').innerHTML = lote.itens.map(i => `<li class="${GRUPO[i.estado]}${i.estado === 'lendo' || i.estado === 'registrando' ? ' agora' : ''}"></li>`).join('');
  $('#lote-fim').classList.toggle('oculto', !prontas || andamento > 0);
  $('#btn-limpar').classList.toggle('oculto', !prontas && !conta('ignorada'));
}

// ─── Ações nos documentos ────────────────────────────
$('#documentos').addEventListener('click', e => {
  const b = e.target.closest('[data-acao]');
  if (!b) return;
  const item = lote.itens.find(i => i.id === Number(b.dataset.id));
  if (!item) return;
  if (b.dataset.acao === 'remover') {
    lote.itens = lote.itens.filter(i => i !== item);
    document.getElementById(`doc-${item.id}`)?.remove();
    if (item.miniatura) URL.revokeObjectURL(item.miniatura);
    atualizarResumo();
  } else if (b.dataset.acao === 'forcar') {
    item.forcar = true;
    mudar(item, 'conferir', 'Na fila para registrar.');
    enviarProximo();
  } else if (b.dataset.acao === 'tentar') {
    mudar(item, 'conferir', 'Na fila para registrar.');
    enviarProximo();
  }
});

$('#documentos').addEventListener('submit', e => {
  const form = e.target.closest('form.digitar');
  if (!form) return;
  e.preventDefault();
  const item = lote.itens.find(i => i.id === Number(form.dataset.id));
  const c = Chave.normalizar($('input', form).value);
  if (!Chave.validar(c)) {
    aviso(c.length === 44 ? 'Algum número está errado: a chave não confere.' : `A chave tem 44 números; você digitou ${c.length}.`, 4000);
    return;
  }
  item.chave = c;
  mudar(item, 'conferir', 'Chave digitada. Na fila para registrar.');
  enviarProximo();
});

$('#btn-limpar').addEventListener('click', () => {
  for (const item of lote.itens.filter(i => CONCLUIDAS.includes(i.estado))) {
    document.getElementById(`doc-${item.id}`)?.remove();
    if (item.miniatura) URL.revokeObjectURL(item.miniatura);
  }
  lote.itens = lote.itens.filter(i => !CONCLUIDAS.includes(i.estado));
  atualizarResumo();
});

// ─── Botões de entrada ───────────────────────────────
$('#btn-escanear').addEventListener('click', () => {
  abrirLeitorChave({ continuo: true, aoLer: (chave, foto) => adicionarLida(chave, foto) });
});
$('#btn-galeria').addEventListener('click', () => $('#arquivo-galeria').click());
$('#btn-foto').addEventListener('click', () => $('#arquivo-foto').click());
for (const id of ['#arquivo-galeria', '#arquivo-foto']) {
  $(id).addEventListener('change', e => {
    adicionarFotos([...e.target.files]);
    e.target.value = '';
  });
}

// Sair no meio: avisa que ainda tem nota sendo lida ou registrada
window.addEventListener('beforeunload', e => {
  if (lote.itens.some(i => GRUPO[i.estado] === 'andamento')) { e.preventDefault(); e.returnValue = ''; }
});

function irParaCadastro() {
  try { sessionStorage.setItem('nf_voltar', '/lote'); } catch { /* sem armazenamento */ }
  location.replace('/nova');
}

// ─── Início ──────────────────────────────────────────
(async () => {
  try {
    const { usuario } = await api('/api/eu');
    if (!usuario) return irParaCadastro();
  } catch { /* sem internet: a tela abre e o envio avisa */ }
  $('#carregando').classList.add('oculto');
  $('#tela-lote').classList.remove('oculto');
  // Arquivos vindos do "Compartilhar" do Android (várias fotos de uma vez)
  if (new URLSearchParams(location.search).has('compartilhado') && 'caches' in window) {
    history.replaceState(null, '', '/lote');
    const cache = await caches.open('compartilhado');
    const fotos = [];
    for (const req of await cache.keys()) {
      const resp = await cache.match(req);
      const blob = await resp.blob();
      if (blob.type.startsWith('image/')) fotos.push(new File([blob], decodeURIComponent(resp.headers.get('X-Nome') || 'foto.jpg'), { type: blob.type }));
      await cache.delete(req);
    }
    adicionarFotos(fotos);
  }
})();
