/**
 * Coleta de commits em TODOS os repositórios e TODAS as branches.
 *
 * O gráfico oficial do GitHub (contributionsCollection) só conta commit na
 * branch default: enquanto o trabalho fica em `Dev`, o calendário fica escuro
 * e o número do perfil subdimensiоna. Aqui a contagem é feita sobre
 * `git log --all` de um clone sem blobs, que enxerga toda ref existente sem
 * precisar enumerar branch por branch nem manter lista de repositórios.
 *
 * Invariante: o histórico só cresce. O arquivo guarda o MAIOR valor já visto
 * por dia, porque `--all` só enxerga o que ainda está referenciado — apagar a
 * branch depois de um squash merge faria o dia desaparecer do gráfico.
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '../..');
const RAW_FILE = path.join(ROOT, '_data/raw-stats.json');
const CALENDAR_FILE = path.join(ROOT, '_data/calendar.json');

/** 53 semanas: mesmo tamanho de grade do gráfico. */
const JANELA_DIAS = 371;

/** Normaliza um conjunto de e-mails para comparação sem caixa. */
function normalizarEmails(lista) {
  const set = new Set();
  (lista || []).forEach((e) => {
    const limpo = String(e || '').trim().toLowerCase();
    if (limpo) set.add(limpo);
  });
  return set;
}

/**
 * Conta commits por dia a partir da saída de `git log --pretty=%aI%x09%ae`.
 * A data é a do próprio commit (`%aI` preserva o fuso do autor), então o dia
 * atribuído é o dia em que o trabalho foi registrado, não o dia em UTC.
 */
function agruparPorDia(linhas, emails) {
  const dias = {};
  let total = 0;
  for (const linha of String(linhas).split('\n')) {
    const [iso, email] = linha.split('\t');
    if (!iso || !email) continue;
    if (emails.size > 0 && !emails.has(email.trim().toLowerCase())) continue;
    const dia = iso.slice(0, 10);
    dias[dia] = (dias[dia] || 0) + 1;
    total += 1;
  }
  return { dias, total };
}

/** Lê todas as refs de um repositório já clonado. */
function lerCommits(dir, emails) {
  const saida = execFileSync(
    'git',
    ['-C', dir, 'log', '--all', '--no-merges', '--pretty=format:%aI%x09%ae'],
    { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }
  );
  return agruparPorDia(saida, emails);
}

/**
 * Clone bare sem blobs (medido: 1,6 MB no repositório maior) para uma pasta
 * temporária. O token vai em cabeçalho, nunca na URL, para não vazar em log.
 */
function clonar(fullName, destino, token) {
  const args = ['clone', '--bare', '--filter=blob:none', '--quiet'];
  if (token) {
    const auth = Buffer.from(`x-access-token:${token}`).toString('base64');
    args.unshift('-c', `http.extraheader=AUTHORIZATION: basic ${auth}`);
  }
  args.push(`https://github.com/${fullName}.git`, destino);
  execFileSync('git', args, { stdio: ['ignore', 'ignore', 'pipe'] });
}

/**
 * E-mails que identificam a conta. A fonte preferida é a própria API
 * (inclui e-mail privado); a lista declarada é reserva. Sem nenhuma das duas
 * o script falha — contar tudo inflaria o gráfico com commits de bot.
 */
async function resolverEmails(token) {
  const declarados = normalizarEmails((process.env.AUTHOR_EMAILS || '').split(','));
  if (!token) return declarados;

  const cabecalhos = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'profile-stats',
  };

  // Preferido: todos os e-mails da conta, inclusive o privado. Exige user:email.
  try {
    const resp = await fetch('https://api.github.com/user/emails', { headers: cabecalhos });
    if (resp.ok) {
      const lista = await resp.json();
      normalizarEmails((lista || []).map((e) => e && e.email)).forEach((e) => declarados.add(e));
      if (declarados.size > 0) return declarados;
    }
  } catch {
    /* cai para a próxima fonte */
  }

  // Reserva: o e-mail público do perfil (nulo quando o dono o esconde).
  try {
    const resp = await fetch('https://api.github.com/user', { headers: cabecalhos });
    if (resp.ok) {
      const perfil = await resp.json();
      normalizarEmails([perfil && perfil.email]).forEach((e) => declarados.add(e));
    }
  } catch {
    /* mantém o que já havia */
  }

  return declarados;
}

/** Mescla preservando o maior valor por dia (histórico monotônico). */
function mesclar(anterior, novo) {
  const dias = {};
  for (const [dia, n] of Object.entries((anterior && anterior.dias) || {})) {
    dias[dia] = n;
  }
  for (const [dia, n] of Object.entries(novo || {})) {
    dias[dia] = Math.max(dias[dia] || 0, n);
  }
  return dias;
}

async function main() {
  const token = process.env.GH_TOKEN || '';
  const raw = JSON.parse(fs.readFileSync(RAW_FILE, 'utf-8'));
  const repositorios = (((raw.data || {}).user || {}).repositories) || {};
  const lista = repositorios.nodes || [];

  if (repositorios.totalCount > lista.length) {
    throw new Error(
      `a descoberta devolveu ${lista.length} de ${repositorios.totalCount} repositórios: ` +
        'aumente first ou ative a paginação, senão o gráfico perde repositórios em silêncio'
    );
  }

  const emails = await resolverEmails(token);
  if (emails.size === 0) {
    throw new Error(
      'nenhum e-mail de autor disponível: o token precisa do escopo user:email ' +
        'ou a variável AUTHOR_EMAILS precisa estar declarada'
    );
  }

  const inicio = new Date(Date.now() - JANELA_DIAS * 86400000);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'commits-'));
  const coletado = {};
  let usados = 0;
  const falhas = [];

  for (const repo of lista) {
    const full = repo.nameWithOwner || repo.name;
    if (!full) continue;
    if (repo.pushedAt && new Date(repo.pushedAt) < inicio) continue;

    const destino = path.join(tmp, full.replace('/', '__'));
    try {
      clonar(full, destino, token);
      const { dias } = lerCommits(destino, emails);
      for (const [dia, n] of Object.entries(dias)) {
        coletado[dia] = (coletado[dia] || 0) + n;
      }
      usados += 1;
    } catch (erro) {
      // A URL do clone não carrega token (ele vai em cabeçalho), então a
      // mensagem do git pode ir para o log sem risco de vazar segredo.
      const bruto = erro.stderr ? String(erro.stderr) : erro.message || '';
      falhas.push(`${full}: ${bruto.trim().split('\n')[0]}`);
    } finally {
      try {
        fs.rmSync(destino, { recursive: true, force: true });
      } catch {
        /* limpeza best-effort */
      }
    }
  }
  fs.rmSync(tmp, { recursive: true, force: true });

  if (usados === 0) {
    throw new Error(`nenhum repositório pôde ser lido. Falhas: ${falhas.join(' | ')}`);
  }

  const anterior = fs.existsSync(CALENDAR_FILE)
    ? JSON.parse(fs.readFileSync(CALENDAR_FILE, 'utf-8'))
    : null;
  const dias = mesclar(anterior, coletado);
  const totalJanela = Object.entries(dias)
    .filter(([dia]) => new Date(dia) >= inicio)
    .reduce((s, [, n]) => s + n, 0);

  if (totalJanela === 0) {
    throw new Error('a janela ficou vazia: recusando publicar um gráfico sem nenhum commit');
  }

  fs.writeFileSync(
    CALENDAR_FILE,
    JSON.stringify(
      {
        geradoEm: new Date().toISOString(),
        fonte: 'git log --all (todos os repositórios e branches)',
        fuso: 'data local do commit',
        repositorios: usados,
        falhas,
        dias,
      },
      null,
      2
    ) + '\n'
  );

  console.log(
    `calendar.json: ${Object.keys(dias).length} dias, ${totalJanela} commits na janela, ` +
      `${usados} repositórios lidos, ${falhas.length} falhas`
  );
  falhas.forEach((f) => console.log(`  aviso: ${f}`));
}

if (require.main === module) {
  main().catch((erro) => {
    console.error(`FALHA ao coletar commits: ${erro.message}`);
    process.exit(1);
  });
}

module.exports = { agruparPorDia, mesclar, normalizarEmails, JANELA_DIAS };
