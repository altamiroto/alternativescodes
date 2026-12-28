// Tela de envio: cadastro (uma vez) → nota + fotos + comentário → sucesso
const estado = {
  config: { maxFileMb: 10, maxAnexos: 10 },
  notaArquivos: [], // PDF e/ou XML
  chave: null,
  anexos: [],       // { file, url }
  enviando: false,
};

const telas = ['cadastro', 'envio'];
function mostrar(tela) {
  for (const t of telas) $(`#tela-${t}`).classList.toggle('oculto', t !== tela);
  // No formulário, o topo mostra "← Minhas notas" no lugar da marca
  $('#voltar-topo').classList.toggle('oculto', tela !== 'envio');
  $('#marca').classList.toggle('oculto', tela === 'envio');
  window.scrollTo(0, 0);
}

function mostrarUsuario(u) {
  $('#quem').innerHTML = u
    ? `Olá, <b>${escapar(u.nome.split(' ')[0])}</b><br><a href="#" id="trocar" class="pequeno">não é você?</a>`
    : '';
  $('#trocar')?.addEventListener('click', e => {
    e.preventDefault();
    $('#cad-nome').value = '';
    $('#cad-email').value = '';
    mostrar('cadastro');
  });
}

// ─── Cadastro ────────────────────────────────────────
$('#form-cadastro').addEventListener('submit', async e => {
  e.preventDefault();
  const erro = $('#cad-erro');
  erro.classList.add('oculto');
  try {
    const { usuario } = await api('/api/cadastro', { json: { nome: $('#cad-nome').value, email: $('#cad-email').value } });
    try { localStorage.setItem('nf_usuario', JSON.stringify(usuario)); } catch { /* sem armazenamento */ }
    // Entrou: volta para onde estava (ex.: "Adicionar várias") ou vai para "Minhas notas"
    // (a menos que tenha chegado com arquivos do "Compartilhar")
    let voltar = null;
    try { voltar = sessionStorage.getItem('nf_voltar'); sessionStorage.removeItem('nf_voltar'); } catch { /* sem armazenamento */ }
    if (voltar === '/lote') { location.href = '/lote'; return; }
    if (!estado.notaArquivos.length) { location.href = '/'; return; }
    mostrarUsuario(usuario);
    mostrar('envio');
  } catch (err) {
    erro.textContent = err.message;
    erro.classList.remove('oculto');
    if (/nome/.test(err.message)) $('#cad-nome').focus();
  }
});

// ─── Passo 1: a nota ─────────────────────────────────
$('#btn-pdf').addEventListener('click', () => $('#arquivo-nota').click());
$('#btn-chave').addEventListener('click', () => {
  $('#painel-chave').classList.toggle('oculto');
  $('#btn-chave').classList.toggle('ativo', !$('#painel-chave').classList.contains('oculto'));
});

$('#arquivo-nota').addEventListener('change', e => {
  adicionarArquivosNota([...e.target.files]);
  e.target.value = '';
});

function adicionarArquivosNota(arquivos) {
  for (const f of arquivos) {
    const ehXml = /\.xml$/i.test(f.name) || /xml/.test(f.type);
    const ehPdf = /\.pdf$/i.test(f.name) || f.type === 'application/pdf';
    if (!ehXml && !ehPdf) { aviso('Escolha um arquivo PDF (ou XML) da nota.', 4000); continue; }
    if (!checarTamanho(f)) continue;
    // um PDF e um XML no máximo
    estado.notaArquivos = estado.notaArquivos.filter(a => (/\.xml$/i.test(a.name) || /xml/.test(a.type)) !== ehXml);
    estado.notaArquivos.push(f);
  }
  desenharNota();
}

function desenharNota() {
  $('#nota-arquivos').innerHTML = estado.notaArquivos.map((f, i) => `
    <div class="arquivo-escolhido">
      <span class="icone" style="font-size:28px">${/xml/i.test(f.name + f.type) ? '🧾' : '📄'}</span>
      <span class="nome">${escapar(f.name)}<br><span class="tam">${fmt.tamanho(f.size)}</span></span>
      <button class="btn pequeno discreto" type="button" data-remover-nota="${i}">Remover</button>
    </div>`).join('');
  $$('[data-remover-nota]').forEach(b => b.addEventListener('click', () => {
    estado.notaArquivos.splice(Number(b.dataset.removerNota), 1);
    desenharNota();
  }));
  $('#btn-pdf').classList.toggle('ativo', estado.notaArquivos.length > 0);
  atualizarBotaoEnviar();
}

async function usarChave(chave) {
  $('#painel-chave').classList.remove('oculto');
  $('#btn-chave').classList.add('ativo');
  $('#campo-chave').value = fmt.chave(chave);
  await conferirChave();
}

$('#btn-ler').addEventListener('click', async () => {
  const chave = await abrirLeitorChave({ aoDeduzir: (possiveis, foto) => mostrarFotoNota(foto, possiveis) });
  if (chave) await usarChave(chave);
});

// Foto da nota direto da galeria (ou da câmera do celular), sem abrir o leitor
$('#btn-foto-nota').addEventListener('click', () => $('#arquivo-foto-nota').click());
let leituraDaFoto = 0; // outra foto escolhida no meio: a leitura antiga não vale mais
$('#arquivo-foto-nota').addEventListener('change', async e => {
  const foto = e.target.files[0];
  e.target.value = '';
  if (!foto) return;
  const vez = ++leituraDaFoto;
  const painel = mostrarFotoNota(foto);
  const texto = t => { if (vez === leituraDaFoto) $('.foto-nota-texto', painel).innerHTML = t; };
  try {
    const { chave, possiveis } = await lerNotaDaFoto(foto, t => texto(escapar(t)));
    if (vez !== leituraDaFoto) return;
    if (chave) {
      texto('✔ Chave encontrada na foto.');
      await usarChave(chave);
    } else if (possiveis.length) {
      mostrarFotoNota(foto, possiveis);
    } else {
      $('#painel-chave').classList.remove('oculto');
      texto('<b>Não deu para ler a chave nesta foto.</b> Tire uma mais de perto, com os números nítidos, ou digite a chave abaixo. '
        + 'Foto recebida pelo WhatsApp perde qualidade: prefira a original.');
    }
  } catch {
    texto('Não foi possível abrir essa foto. Tente outra ou digite a chave.');
  } finally {
    if (vez === leituraDaFoto) painel.classList.remove('lendo');
  }
});

let urlFotoNota = null;
function mostrarFotoNota(foto, possiveis) {
  const painel = $('#foto-nota');
  if (urlFotoNota) URL.revokeObjectURL(urlFotoNota);
  urlFotoNota = URL.createObjectURL(foto);
  painel.className = possiveis ? '' : 'lendo';
  painel.innerHTML = `
    <div class="foto-nota"><a href="${urlFotoNota}" target="_blank" title="Ver a foto"><img src="${urlFotoNota}" alt="Foto da nota"></a>
      <p class="foto-nota-texto">Lendo a foto…</p></div><div class="possiveis"></div>`;
  if (possiveis) {
    $('.foto-nota-texto', painel).innerHTML = textoPossiveis(possiveis);
    mostrarPossiveis($('.possiveis', painel), possiveis, async chave => {
      $('.possiveis', painel).innerHTML = '';
      $('.foto-nota-texto', painel).textContent = '✔ Chave escolhida.';
      await usarChave(chave);
    });
  }
  return painel;
}

$('#campo-chave').addEventListener('input', () => {
  const campo = $('#campo-chave');
  const limpo = Chave.normalizar(campo.value).slice(0, 44);
  const formatado = fmt.chave(limpo);
  if (campo.value !== formatado) campo.value = formatado;
  conferirChave();
});

let ultimaConsulta = '';
async function conferirChave() {
  const c = Chave.normalizar($('#campo-chave').value);
  const status = $('#chave-status');
  estado.chave = null;
  if (!c) {
    status.innerHTML = '';
  } else if (c.length < 44) {
    status.innerHTML = `<div class="aviso atencao">Faltam ${44 - c.length} números.</div>`;
  } else if (!Chave.validar(c)) {
    status.innerHTML = '<div class="aviso erro">Essa chave não confere. Confira os números com a nota.</div>';
  } else {
    estado.chave = c;
    status.innerHTML = '<div class="aviso ok">✔ Chave correta.</div>';
    if (ultimaConsulta !== c) {
      ultimaConsulta = c;
      try {
        const r = await api(`/api/chave/${c}`);
        if (estado.chave !== c) return;
        const d = r.dados;
        let html = `<div class="aviso ok">✔ Chave correta: ${d.modelo === '65' ? 'NFC-e' : 'NF'} ${fmt.numero(d.numero)} · Série ${d.serie}<br>
          <span class="pequeno">CNPJ do fornecedor ${fmt.cnpj(d.emitente_cnpj)}</span></div>`;
        if (r.registros_anteriores.length) {
          const a = r.registros_anteriores[0];
          html += `<div class="aviso atencao">Essa nota já foi registrada em ${fmt.dataHora(a.created_at)}${a.criado_por_nome ? ` por ${escapar(a.criado_por_nome)}` : ''} (${fmt.registro(a.id)}).
            Se for para corrigir, pode enviar de novo.</div>`;
        }
        status.innerHTML = html;
      } catch { /* sem internet: a validação local já basta */ }
    }
  }
  atualizarBotaoEnviar();
}

// ─── Passo 2: fotos e vídeos ─────────────────────────
$('#btn-foto').addEventListener('click', () => $('#arquivo-foto').click());
$('#btn-galeria').addEventListener('click', () => $('#arquivo-galeria').click());
for (const id of ['#arquivo-foto', '#arquivo-galeria']) {
  $(id).addEventListener('change', async e => {
    await adicionarAnexos([...e.target.files]);
    e.target.value = '';
  });
}

function checarTamanho(f) {
  if (f.size > estado.config.maxFileMb * 1024 * 1024) {
    const dica = f.type.startsWith('video/') ? ' Grave um vídeo mais curto (cerca de 15 segundos).' : '';
    aviso(`"${f.name}" é grande demais (${fmt.tamanho(f.size)}). O limite é ${estado.config.maxFileMb} MB.${dica}`, 6000);
    return false;
  }
  return true;
}

// Fotos grandes são reduzidas no próprio aparelho antes de enviar
async function comprimirImagem(f) {
  if (!/^image\/(jpeg|png|webp)$/.test(f.type) || f.size < 1.5 * 1024 * 1024) return f;
  try {
    const bmp = await createImageBitmap(f, { imageOrientation: 'from-image' });
    const escala = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * escala);
    canvas.height = Math.round(bmp.height * escala);
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.82));
    if (!blob || blob.size >= f.size) return f;
    return new File([blob], f.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch {
    return f;
  }
}

async function adicionarAnexos(arquivos) {
  for (const original of arquivos) {
    if (estado.anexos.length >= estado.config.maxAnexos) {
      aviso(`Máximo de ${estado.config.maxAnexos} arquivos por envio.`, 4000);
      break;
    }
    const f = await comprimirImagem(original);
    if (!checarTamanho(f)) continue;
    estado.anexos.push({ file: f, url: URL.createObjectURL(f) });
  }
  desenharAnexos();
}

function desenharAnexos() {
  $('#miniaturas').innerHTML = estado.anexos.map(({ file, url }, i) => {
    let visual;
    if (file.type.startsWith('image/')) visual = `<img src="${url}" alt="">`;
    else if (file.type.startsWith('video/')) visual = `<video src="${url}#t=0.1" muted playsinline preload="metadata"></video>`;
    else visual = `<span class="tipo">📎 ${escapar(file.name)}</span>`;
    return `<div class="miniatura">${visual}<span class="peso">${fmt.tamanho(file.size)}</span>
      <button type="button" aria-label="Remover" data-remover="${i}">✕</button></div>`;
  }).join('');
  $$('[data-remover]').forEach(b => b.addEventListener('click', () => {
    const [removido] = estado.anexos.splice(Number(b.dataset.remover), 1);
    URL.revokeObjectURL(removido.url);
    desenharAnexos();
  }));
}

// ─── Enviar ──────────────────────────────────────────
function podeEnviar() {
  return !estado.enviando && (estado.notaArquivos.length > 0 || !!estado.chave);
}

function atualizarBotaoEnviar() {
  $('#btn-enviar').disabled = !podeEnviar();
  $('#enviar-dica').classList.toggle('oculto', podeEnviar() || estado.enviando);
}

function enviarComProgresso(form) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/notas');
    xhr.upload.onprogress = e => {
      if (e.lengthComputable) $('#progresso > div').style.width = `${Math.round((e.loaded / e.total) * 100)}%`;
    };
    // arquivo enviado: o servidor ainda pode estar buscando a nota completa pela chave (alguns segundos)
    xhr.upload.onload = () => { $('#btn-enviar').textContent = 'Buscando a nota completa…'; };
    xhr.onload = () => {
      let dados = null;
      try { dados = JSON.parse(xhr.responseText); } catch { /* resposta vazia */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(dados);
      else reject(Object.assign(new Error(dados?.erro || 'Não foi possível enviar. Tente de novo.'), { status: xhr.status }));
    };
    xhr.onerror = () => reject(new Error('Sem conexão com a internet. Verifique e toque em Enviar de novo.'));
    xhr.send(form);
  });
}

$('#btn-enviar').addEventListener('click', async () => {
  if (!podeEnviar()) return;
  const erro = $('#envio-erro');
  erro.classList.add('oculto');
  estado.enviando = true;
  const botao = $('#btn-enviar');
  botao.textContent = 'Adicionando…';
  atualizarBotaoEnviar();
  $('#progresso').classList.remove('oculto');

  const form = new FormData();
  for (const f of estado.notaArquivos) form.append('nota', f, f.name);
  if (estado.chave) form.append('chave', estado.chave);
  for (const { file } of estado.anexos) form.append('anexos', file, file.name);
  form.append('comentario', $('#comentario').value);
  form.append('uma_nota', '1'); // PDF + XML + chave desta tela são a mesma nota

  try {
    const r = await enviarComProgresso(form);
    irParaImpressao(r);
  } catch (err) {
    if (err.status === 401) { mostrar('cadastro'); return; }
    erro.textContent = err.message;
    erro.classList.remove('oculto');
  } finally {
    estado.enviando = false;
    botao.textContent = '✔ Adicionar nota';
    $('#progresso').classList.add('oculto');
    $('#progresso > div').style.width = '0';
    atualizarBotaoEnviar();
  }
});

// Nota salva: volta para "Minhas notas", já com ela marcada para imprimir
function irParaImpressao(r) {
  const nota = r.notas[0];
  const params = new URLSearchParams({ nova: nota.id });
  // registros anteriores com a mesma chave (para avisar que pode ser repetida)
  if (nota.registros_anteriores?.length) params.set('repetida', nota.registros_anteriores.map(a => a.id).join(','));
  // resultado da busca da nota completa pela chave (Meu Danfe). A falha só importa quando o que
  // foi enviado não trouxe os dados (ex.: só a chave, ou PDF escaneado).
  const incompleta = !nota.nota?.itens?.length || !nota.nota?.emitente_nome;
  if (nota.consulta?.status === 'completa') params.set('consulta', 'ok');
  else if (nota.consulta?.status === 'falhou' && incompleta) params.set('consulta', nota.consulta.codigo || 'falhou');
  location.href = `/?${params}`;
}

// ─── Arquivos vindos do "Compartilhar" do Android ────
async function receberCompartilhados() {
  if (!new URLSearchParams(location.search).has('compartilhado') || !('caches' in window)) return;
  history.replaceState(null, '', '/nova');
  const cache = await caches.open('compartilhado');
  const chaves = await cache.keys();
  const arquivos = [];
  for (const req of chaves) {
    const resp = await cache.match(req);
    const blob = await resp.blob();
    arquivos.push(new File([blob], decodeURIComponent(resp.headers.get('X-Nome') || 'arquivo'), { type: blob.type }));
    await cache.delete(req);
  }
  const ehNota = f => /\.(pdf|xml)$/i.test(f.name) || /pdf|xml/.test(f.type);
  adicionarArquivosNota(arquivos.filter(ehNota));
  await adicionarAnexos(arquivos.filter(f => !ehNota(f)));
}

// ─── Início ──────────────────────────────────────────
(async function iniciar() {
  try {
    estado.config = await api('/api/config');
    $('#limite-txt').textContent = `Até ${estado.config.maxAnexos} arquivos, de no máximo ${estado.config.maxFileMb} MB cada.`;
  } catch { /* usa o padrão */ }

  let usuario = null;
  try { usuario = (await api('/api/eu')).usuario; } catch { /* offline */ }

  // Cookie perdido mas o aparelho lembra quem é: refaz o cadastro em silêncio
  if (!usuario) {
    try {
      const salvo = JSON.parse(localStorage.getItem('nf_usuario') || 'null');
      if (salvo?.email) {
        usuario = (await api('/api/cadastro', { json: salvo })).usuario;
      }
    } catch { /* segue para o cadastro */ }
  }

  if (usuario && new URLSearchParams(location.search).has('trocar')) {
    history.replaceState(null, '', '/nova');
    mostrar('cadastro');
  } else if (usuario) {
    mostrarUsuario(usuario);
    mostrar('envio');
  } else {
    mostrar('cadastro');
  }
  await receberCompartilhados();
})();
