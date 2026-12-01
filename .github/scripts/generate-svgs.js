const fs = require('fs');
const path = require('path');

const RAW_FILE = path.join(__dirname, '../../_data/raw-stats.json');
const ASSETS_DIR = path.join(__dirname, '../../assets');
const STATS_FILE = path.join(__dirname, '../../_data/stats.json');
const CALENDAR_FILE = path.join(__dirname, '../../_data/calendar.json');

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

// ─── Activity Graph SVG ────────────────────────────────────────────

// A grade começa no domingo da semana de (hoje - 364) e termina hoje, o que
// reproduz a geometria do gráfico do GitHub (365 a 371 células, 53 colunas).
function chaveLocal(d) {
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mes}-${dia}`;
}

function domingoDaSemana(d) {
  const x = new Date(d);
  while (x.getDay() !== 0) x.setDate(x.getDate() - 1);
  return x;
}

function cellsDaJanela(dias) {
  const fim = new Date();
  fim.setHours(12, 0, 0, 0);
  const referencia = new Date(fim);
  referencia.setDate(referencia.getDate() - 364);
  const inicio = domingoDaSemana(referencia);

  const celulas = [];
  const cursor = new Date(inicio);
  while (cursor <= fim) {
    const chave = chaveLocal(cursor);
    celulas.push({ data: chave, count: dias[chave] || 0 });
    cursor.setDate(cursor.getDate() + 1);
  }
  return celulas;
}

function generateActivityGraph(fonte) {
  const celulas = cellsDaJanela((fonte && fonte.dias) || {});
  const rotulo = (fonte && fonte.rotulo) || 'commits em todas as branches';
  const total = celulas.reduce((s, c) => s + c.count, 0);

  const cellSize = 13;
  const cellGap = 2;
  const cols = Math.ceil(celulas.length / 7);
  const w = cols * (cellSize + cellGap) + 60;
  const h = 7 * (cellSize + cellGap) + 80;

  // Escala de cor: a referência do topo é o P90 dos dias com atividade, não o
  // máximo. Com `count / max`, um único dia de importação (99 commits) jogava
  // 93% dos dias para a faixa mais escura. O expoente 0,75 preserva a
  // saturação no P90 e levanta o pé da escala: com a curva linear um terço dos
  // dias ficava abaixo de 0,2 e o dia de 1 commit virava quase a cor da célula
  // vazia. Mediana (8 commits) sai de 0,08 para 0,48 de intensidade.
  const ativos = celulas
    .map((c) => c.count)
    .filter((n) => n > 0)
    .sort((a, b) => a - b);
  const percentil = (q) =>
    ativos.length ? ativos[Math.min(ativos.length - 1, Math.floor(q * (ativos.length - 1)))] : 1;
  const escala = Math.max(1, percentil(0.9));
  const getColor = (count) => {
    if (!count) return '#161b22';
    const intensity = Math.min(count / escala, 1) ** 0.75;
    const r = Math.round(14 + intensity * 48);
    const g = Math.round(27 + intensity * 118);
    // 34 + 255 estourava o canal (rgb(62,145,289) é cor inválida): o topo da
    // escala tem de cair exatamente em 255.
    const b = Math.round(34 + intensity * (255 - 34));
    return `rgb(${r},${g},${b})`;
  };

  let cells = '';
  celulas.forEach((celula, i) => {
    const x = Math.floor(i / 7) * (cellSize + cellGap) + 55;
    const y = (i % 7) * (cellSize + cellGap) + 40;
    cells += `    <rect x="${x}" y="${y}" width="${cellSize}" height="${cellSize}" rx="3" fill="${getColor(celula.count)}" />\n`;
  });

  const dayLabels = ['', 'Seg', '', 'Qua', '', 'Sex', ''];
  let labels = '';
  dayLabels.forEach((label, i) => {
    if (label) {
      labels += `    <text x="10" y="${i * (cellSize + cellGap) + 50}" fill="#8b949e" font-size="10" font-family="system-ui">${label}</text>\n`;
    }
  });

  const nomesMes = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  let monthLabels = '';
  let mesAnterior = null;
  celulas.forEach((celula, i) => {
    const [ano, mes] = celula.data.split('-').map(Number);
    const chave = `${ano}-${mes}`;
    if (mesAnterior !== null && chave !== mesAnterior) {
      const x = Math.floor(i / 7) * (cellSize + cellGap) + 55;
      monthLabels += `    <text x="${x}" y="28" fill="#8b949e" font-size="10" font-family="system-ui">${nomesMes[mes - 1]}</text>\n`;
    }
    mesAnterior = chave;
  });

  // A legenda usa a mesma função de cor das células: antes ela tinha verdes
  // fixos enquanto o gráfico pintava em azul, e nenhuma cor batia.
  const degraus = [0.25, 0.5, 0.75, 1].map((f) => getColor(Math.max(1, Math.round(escala * f))));
  let legenda = '';
  degraus.forEach((cor, i) => {
    legenda += `  <rect x="${w - 110 + i * 14}" y="${h - 23}" width="10" height="10" rx="2" fill="${cor}" />\n`;
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="background:#0d1117;border-radius:6px">
  <rect width="${w}" height="${h}" fill="#0d1117" rx="6" />
  ${monthLabels}
  ${labels}
  ${cells}
  <text x="12" y="${h - 15}" fill="#8b949e" font-size="11" font-family="system-ui">
    ${total} ${rotulo} nos últimos 12 meses
  </text>
  <text x="${w - 116}" y="${h - 15}" fill="#8b949e" font-size="11" font-family="system-ui" text-anchor="end">Menos</text>
${legenda}  <text x="${w - 20}" y="${h - 15}" fill="#8b949e" font-size="11" font-family="system-ui" text-anchor="end">Mais</text>
</svg>`;
}

// ─── Stats Card SVG ────────────────────────────────────────────────

function generateStatsCard(data) {
  const w = 530, h = 280;

  // Top stats row
  const items = [
    { label: 'Commits', value: data.totalCommits, color: '#58a6ff' },
    { label: 'Repositórios', value: data.totalRepos, color: '#238636' },
    { label: 'Stars', value: data.totalStars, color: '#e3b341' },
    { label: 'Seguidores', value: data.totalFollowers, color: '#2da44e' },
    { label: 'Pull Requests', value: data.totalPullRequests, color: '#8957e5' },
  ];

  let statsRow = '';
  items.forEach((item, i) => {
    const x = 15 + (i % 3) * 170;
    const y = 35 + Math.floor(i / 3) * 42;
    statsRow += `
    <text x="${x}" y="${y}" fill="#8b949e" font-size="11" font-family="system-ui">${item.label}</text>
    <text x="${x}" y="${y + 18}" fill="#c9d1d9" font-size="20" font-weight="bold" font-family="system-ui">${item.value}</text>`;
  });

  // Language bars - estilo horizontal comprido
  const barMaxW = 370;
  let langsHtml = '';
  data.topLanguages.forEach((lang, i) => {
    const y = 125 + i * 30;
    const fillW = Math.round(barMaxW * lang.pct / 100);
    const fillEndX = 115 + fillW;
    const bar = lang.pct > 0
      ? `<rect x="115" y="${y + 2}" width="${fillW}" height="18" rx="4" fill="#${lang.color}" />`
      : '';
    langsHtml += `
    <text x="15" y="${y + 15}" fill="#c9d1d9" font-size="13" font-family="system-ui" font-weight="600">${lang.name}</text>
    <rect x="115" y="${y + 2}" width="${barMaxW}" height="18" rx="4" fill="#21262d" />
    ${bar}
    <text x="${fillEndX + 5}" y="${y + 15}" fill="#8b949e" font-size="13" font-family="system-ui">${lang.pct}%</text>`;
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="background:#0d1117;border-radius:6px">
  <rect width="${w}" height="${h}" fill="#0d1117" rx="6" />
  <text x="15" y="20" fill="#58a6ff" font-size="14" font-weight="bold" font-family="system-ui">📊 GitHub Stats</text>
  ${statsRow}
  <line x1="15" y1="115" x2="${w - 15}" y2="115" stroke="#21262d" stroke-width="1" />
  <text x="15" y="108" fill="#8b949e" font-size="11" font-family="system-ui">LINGUAGENS</text>
  ${langsHtml}
</svg>`;
}

// ─── Main ──────────────────────────────────────────────────────────

/**
 * Fonte do calendário. O `calendar.json` é produzido por collect-commits.js e
 * enxerga todas as branches; sem ele o gráfico cai para o calendário oficial
 * do GitHub e o rodapé diz isso — a imagem nunca mente sobre a própria fonte.
 */
function carregarFonte(user) {
  if (fs.existsSync(CALENDAR_FILE)) {
    const cal = JSON.parse(fs.readFileSync(CALENDAR_FILE, 'utf-8'));
    console.log(
      `fonte: calendar.json — ${cal.repositorios || 0} repositórios, ` +
        `${Object.keys(cal.dias || {}).length} dias registrados`
    );
    return { dias: cal.dias || {}, rotulo: 'commits em todas as branches' };
  }

  const cal = user.contributionsCollection.contributionCalendar;
  const dias = {};
  cal.weeks.forEach((week) => {
    week.contributionDays.forEach((day) => {
      dias[day.date] = day.contributionCount;
    });
  });
  console.log('fonte: contributionsCollection do GitHub (fallback: só branch default)');
  return { dias, rotulo: 'contribuições (branch default do GitHub)' };
}

function main() {
  ensureDir(ASSETS_DIR);

  // Carrega dados crus da GraphQL
  const raw = JSON.parse(fs.readFileSync(RAW_FILE, 'utf-8'));
  const user = raw.data.user;

  // Activity Graph
  const graphSvg = generateActivityGraph(carregarFonte(user));
  fs.writeFileSync(path.join(ASSETS_DIR, 'activity-graph.svg'), graphSvg);
  console.log('✅ assets/activity-graph.svg generated');

  // Stats Card
  const statsData = JSON.parse(fs.readFileSync(STATS_FILE, 'utf-8'));
  const cardSvg = generateStatsCard(statsData);
  fs.writeFileSync(path.join(ASSETS_DIR, 'stats-card.svg'), cardSvg);
  console.log('✅ assets/stats-card.svg generated');
}

main();
