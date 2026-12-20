// ============================================================================
// BVC Tracker Live — Actualizador Automático (GitHub Actions -> bvc-market.json)
// Descarga la pizarra oficial de la BVC (admin-ajax.php) + históricos 1A (.CR)
// de Yahoo Finance y genera un único archivo estático optimizado para CDN.
// Requisitos: Node.js 18+ (fetch nativo, sin dependencias externas / sin npm install)
// ============================================================================

import fs from 'node:fs/promises';
import path from 'node:path';

const OUTPUT_FILE = path.resolve(process.cwd(), 'data', 'bvc-market.json');

// Catálogo base de los 45 emisores conocidos de la Bolsa de Valores de Caracas
const BASE_ISSUERS = [
  { ticker: 'BPV',   name: 'Banco Provincial, S.A.' },
  { ticker: 'BVCC',  name: 'Bolsa de Valores de Caracas' },
  { ticker: 'BNC',   name: 'Banco Nacional de Crédito' },
  { ticker: 'BVL',   name: 'Banco de Venezuela' },
  { ticker: 'MVZ.A', name: 'Mercantil Servicios Financieros Clase A' },
  { ticker: 'MVZ.B', name: 'Mercantil Servicios Financieros Clase B' },
  { ticker: 'RST',   name: 'C.A. Ron Santa Teresa' },
  { ticker: 'RST.B', name: 'Ron Santa Teresa Clase B' },
  { ticker: 'SVS',   name: 'Siderúrgica Venezolana SIVENSA, S.A.' },
  { ticker: 'ABC.A', name: 'Banco del Caribe Clase A' },
  { ticker: 'BFB',   name: 'Banco Fondo Común, C.A.' },
  { ticker: 'EFE',   name: 'Productos EFE' },
  { ticker: 'ENV',   name: 'Envases Venezolanos' },
  { ticker: 'FNC',   name: 'Fábrica Nacional de Cementos' },
  { ticker: 'FNV',   name: 'Fábrica Nacional de Vidrio' },
  { ticker: 'GZL',   name: 'Grupo Zuliano' },
  { ticker: 'IVC.A', name: 'INVACA Clase A' },
  { ticker: 'IVC.B', name: 'INVACA Clase B' },
  { ticker: 'MPA',   name: 'Manufacturas de Papel (MANPA)' },
  { ticker: 'PGR',   name: 'Proagro' },
  { ticker: 'PTN',   name: 'Protinal' },
  { ticker: 'CCR',   name: 'Cerámica Carabobo' },
  { ticker: 'CGQ',   name: 'Corp. Grupo Químico' },
  { ticker: 'CRM.A', name: 'Corimon' },
  { ticker: 'COR.A', name: 'Corporación Industrial de Energía' },
  { ticker: 'DOM',   name: 'Domínguez & Cía.' },
  { ticker: 'TDV.D', name: 'CANTV Clase D' },
  { ticker: 'ALZ.B', name: 'Alalza Inversiones B' },
  { ticker: 'ARC.A', name: 'Arca Inm. y Valores A' },
  { ticker: 'ARC.B', name: 'Arca Inm. y Valores B' },
  { ticker: 'CCP.B', name: 'Clabe Capital B' },
  { ticker: 'FFV.A', name: 'Fivenca Fondo A' },
  { ticker: 'FFV.B', name: 'Fivenca Fondo B' },
  { ticker: 'GMC.B', name: 'Grupo Mantra B' },
  { ticker: 'ICP.B', name: 'Inversiones Crecepymes B' },
  { ticker: 'IMP.B', name: 'Impulsa Venture B' },
  { ticker: 'MTC.B', name: 'Montesco Capital B' },
  { ticker: 'PCP.B', name: 'Fondo Petrolia B' },
  { ticker: 'PER',   name: 'PC-IBC Fondo Mutual' },
  { ticker: 'PIV.B', name: 'PIVCA Clase B' },
  { ticker: 'PRO',   name: 'Provinser, C.A.' },
  { ticker: 'RFM',   name: 'Rendivalores Fondo' },
  { ticker: 'TPG',   name: 'C.A. Telares de Palo Grande' },
  { ticker: 'VMV.B', name: 'Venezuela Mobility Ventures Clase B' },
  { ticker: 'VNA.B', name: 'Venealternative, S.A. Clase B' }
];

function formatDateKeyCaracas(dateObj = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Caracas',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(dateObj);
  } catch {
    return dateObj.toISOString().slice(0, 10);
  }
}

function formatTimeCaracas(dateObj = new Date()) {
  try {
    return dateObj.toLocaleTimeString('es-VE', {
      timeZone: 'America/Caracas',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return dateObj.toISOString().slice(11, 16);
  }
}

function toCleanTicker(raw) {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/\.CR$/i, '')
    .replace(/-/g, '.');
}

function toYahooSymbol(cleanTicker) {
  return `${cleanTicker.replace(/\./g, '-')}.CR`;
}

function parseBvcNumber(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
  let s = String(raw ?? '').trim().replace(/\s+/g, '');
  if (!s) return NaN;
  if (s.startsWith('-.')) s = `-0${s.slice(1)}`;
  else if (s.startsWith('.')) s = `0${s}`;
  if (/^-?\d+(\.\d+)?$/.test(s)) return parseFloat(s);

  // Fallback formato venezolano (1.234,56)
  s = s.replace(/[^\d.,\-]/g, '');
  if (s.includes(',') && s.includes('.')) {
    return s.lastIndexOf(',') > s.lastIndexOf('.')
      ? parseFloat(s.replace(/\./g, '').replace(',', '.'))
      : parseFloat(s.replace(/,/g, ''));
  }
  if (s.includes(',')) {
    return /^-?\d{1,3}(,\d{3})+$/.test(s)
      ? parseFloat(s.replace(/,/g, ''))
      : parseFloat(s.replace(',', '.'));
  }
  return parseFloat(s);
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    clearTimeout(timer);
    return res;
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

// ----------------------------------------------------------------------------
// 1. Cargar archivo previo para NO perder cierres ni históricos si un emisor falla
// ----------------------------------------------------------------------------
async function loadPreviousData() {
  try {
    const raw = await fs.readFile(OUTPUT_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.items && typeof parsed.items === 'object') {
      return parsed;
    }
  } catch {
    // Primera ejecución: aún no existe data/bvc-market.json
  }
  return { items: {} };
}

// ----------------------------------------------------------------------------
// 2. Consultar API oficial JSON de la Bolsa de Valores de Caracas
// ----------------------------------------------------------------------------
async function fetchOfficialBvcBoard() {
  const boardMap = new Map();
  let cutoffTime = null;

  try {
    const res = await fetchWithTimeout(
      'https://www.bolsadecaracas.com/wp-admin/admin-ajax.php',
      {
        method: 'POST',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          'Accept': 'application/json, text/javascript, */*; q=0.01',
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest',
          'Origin': 'https://www.bolsadecaracas.com',
          'Referer': 'https://www.bolsadecaracas.com/resumen-mercado/'
        },
        body: 'action=resumenMercadoRentaVariable'
      },
      12000
    );

    if (!res.ok) {
      console.warn(`[BVC] HTTP ${res.status} en admin-ajax.php`);
      return { boardMap, cutoffTime };
    }

    const text = (await res.text()).replace(/^\uFEFF/, '').trim();
    const payload = JSON.parse(text);
    const rows = Array.isArray(payload)
      ? payload
      : (payload.response || payload.data || payload.items || []);

    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const ticker = toCleanTicker(row.COD_SIMB ?? row.SSIMBOLO ?? row.SIMBOLO);
      const lastPrice = parseBvcNumber(row.PRECIO ?? row.ULTIMO_PRECIO);
      if (!/^[A-Z0-9]{2,6}(\.[A-Z0-9]{1,2})?$/.test(ticker) || !Number.isFinite(lastPrice) || lastPrice <= 0.001) {
        continue;
      }
      if (!cutoffTime && row.HORA) {
        const m = String(row.HORA).match(/\b(\d{2}:\d{2})/);
        if (m) cutoffTime = m[1];
      }
      const variation = parseBvcNumber(row.VAR_ABS ?? row.VARIACION);
      const variationRel = parseBvcNumber(row.VAR_REL ?? row.VAR_PORC);
      const amountBs = parseBvcNumber(row.MONTO_EFECTIVO);
      const volume = parseBvcNumber(row.VOLUMEN ?? row.TITULOS);

      boardMap.set(ticker, {
        ticker,
        name: String(row.DESC_SIMB ?? row.NOMBRE ?? ticker).trim() || ticker,
        lastPrice: Number(lastPrice.toFixed(2)),
        variation: Number.isFinite(variation) ? Number(variation.toFixed(2)) : null,
        variationRel: Number.isFinite(variationRel) ? Number(variationRel.toFixed(2)) : null,
        amountBs: Number.isFinite(amountBs) && amountBs >= 0 ? Number(amountBs.toFixed(2)) : null,
        volume: Number.isFinite(volume) && volume >= 0 ? Math.floor(volume) : null
      });
    }
    console.log(`[BVC] Pizarra oficial descargada: ${boardMap.size} emisores (corte ${cutoffTime || 's/h'})`);
  } catch (err) {
    console.warn(`[BVC] Error consultando pizarra oficial: ${err.message}`);
  }

  return { boardMap, cutoffTime };
}

// ----------------------------------------------------------------------------
// 3. Descargar histórico 1A desde Yahoo Finance (.CR)
// ----------------------------------------------------------------------------
async function fetchYahooHistory(cleanTicker) {
  const yahooSymbol = toYahooSymbol(cleanTicker);
  const hosts = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];

  for (const host of hosts) {
    const url = `https://${host}/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?range=1y&interval=1d`;
    try {
      const res = await fetchWithTimeout(
        url,
        {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            'Accept': 'application/json'
          }
        },
        9000
      );
      if (res.status === 404) return null;
      if (!res.ok) continue;

      const json = await res.json();
      const result = json?.chart?.result?.[0];
      if (!result || !Array.isArray(result.timestamp)) continue;

      const timestamps = result.timestamp;
      const closes = result.indicators?.quote?.[0]?.close || [];
      const metaPrice = Number(result.meta?.regularMarketPrice);

      const seriesMap = new Map();
      let lastClose = null;
      for (let i = 0; i < timestamps.length; i++) {
        const raw = closes[i];
        if (raw !== null && raw !== undefined && Number.isFinite(raw) && raw > 0) {
          lastClose = Number(raw.toFixed(2));
        }
        if (lastClose !== null) {
          const dk = formatDateKeyCaracas(new Date(timestamps[i] * 1000));
          // Formato compacto [fecha, cierre] para mantener el JSON ligero en CDN
          seriesMap.set(dk, [dk, lastClose]);
        }
      }

      const history = Array.from(seriesMap.values()).sort((a, b) => a[0].localeCompare(b[0]));
      if (history.length < 2) return null;

      const latestPrice = Number.isFinite(metaPrice) && metaPrice > 0
        ? Number(metaPrice.toFixed(2))
        : history[history.length - 1][1];

      return { price: latestPrice, history };
    } catch {
      // Intenta con el siguiente host de Yahoo
    }
  }
  return null;
}

// ----------------------------------------------------------------------------
// 4. Ejecución principal
// ----------------------------------------------------------------------------
async function main() {
  const now = new Date();
  const syncedDateKey = formatDateKeyCaracas(now);
  const syncedAt = formatTimeCaracas(now);
  const syncedIso = now.toISOString();

  const previous = await loadPreviousData();
  const { boardMap, cutoffTime } = await fetchOfficialBvcBoard();

  // Unir catálogo base + cualquier nuevo emisor descubierto en la BVC
  const issuersMap = new Map(BASE_ISSUERS.map(i => [i.ticker, { ...i }]));
  for (const [ticker, row] of boardMap.entries()) {
    if (!issuersMap.has(ticker)) {
      issuersMap.set(ticker, { ticker, name: row.name || ticker });
      console.log(`[AUTO] Nuevo emisor detectado en BVC: ${ticker} (${row.name})`);
    }
  }

  const allIssuers = Array.from(issuersMap.values());
  const nextItems = {};
  let bvcCount = 0;
  let yahooCount = 0;
  let keptPreviousCount = 0;

  // Procesar en lotes de 4 para no saturar Yahoo Finance y terminar en ~15 segundos
  const BATCH_SIZE = 4;
  for (let i = 0; i < allIssuers.length; i += BATCH_SIZE) {
    const batch = allIssuers.slice(i, i + BATCH_SIZE);
    await Promise.all(batch.map(async (issuer) => {
      const ticker = issuer.ticker;
      const bvcRow = boardMap.get(ticker) || null;
      const prev = previous.items?.[ticker] || null;
      const yahooData = await fetchYahooHistory(ticker);

      // Definir historial: priorizar Yahoo fresco; sino conservar el previo real
      let history = yahooData?.history || prev?.history || [];
      let price = null;
      let source = null;
      let itemSyncedDateKey = prev?.syncedDateKey || null;
      let itemSyncedAt = prev?.syncedAt || null;
      let itemSyncedIso = prev?.syncedIso || null;
      let boardCutoff = bvcRow ? (cutoffTime || syncedAt) : (prev?.boardCutoff || null);

      if (bvcRow && bvcRow.lastPrice > 0) {
        price = bvcRow.lastPrice;
        source = 'BVC Oficial (Hoy)';
        itemSyncedDateKey = syncedDateKey;
        itemSyncedAt = syncedAt;
        itemSyncedIso = syncedIso;
        bvcCount++;
      } else if (yahooData && yahooData.price > 0) {
        price = yahooData.price;
        source = 'Yahoo .CR (En vivo)';
        itemSyncedDateKey = syncedDateKey;
        itemSyncedAt = syncedAt;
        itemSyncedIso = syncedIso;
        yahooCount++;
      } else if (prev && Number(prev.price) > 0) {
        price = Number(prev.price);
        source = prev.source || 'Caché local';
        keptPreviousCount++;
      }

      if (yahooData) yahooCount = Math.max(yahooCount, 0);

      // Anclar el último cierre del historial al precio actual si tenemos ambos
      if (price !== null && history.length >= 2) {
        history = history.map(pt => [pt[0], Number(pt[1])]);
        history[history.length - 1] = [syncedDateKey, price];
      }

      if (price !== null || history.length >= 2) {
        nextItems[ticker] = {
          name: bvcRow?.name || issuer.name,
          price,
          source,
          syncedDateKey: itemSyncedDateKey,
          syncedAt: itemSyncedAt,
          syncedIso: itemSyncedIso,
          boardCutoff,
          variation: bvcRow?.variation ?? prev?.variation ?? null,
          variationRel: bvcRow?.variationRel ?? prev?.variationRel ?? null,
          amountBs: bvcRow?.amountBs ?? prev?.amountBs ?? null,
          volume: bvcRow?.volume ?? prev?.volume ?? null,
          history
        };
      }
    }));
    // Pausa suave entre lotes
    if (i + BATCH_SIZE < allIssuers.length) {
      await new Promise(r => setTimeout(r, 350));
    }
  }

  const outputPayload = {
    ok: true,
    generatedAt: syncedIso,
    syncedDateKey,
    syncedAt,
    cutoffTime: cutoffTime || syncedAt,
    totalIssuers: allIssuers.length,
    bvcOfficialCount: bvcCount,
    yahooFreshCount: yahooCount,
    keptPreviousCount,
    itemsCount: Object.keys(nextItems).length,
    issuers: allIssuers,
    items: nextItems
  };

  await fs.mkdir(path.dirname(OUTPUT_FILE), { recursive: true });
  await fs.writeFile(OUTPUT_FILE, JSON.stringify(outputPayload), 'utf8');

  console.log(
    `[OK] Generado ${OUTPUT_FILE} -> ${outputPayload.itemsCount}/${allIssuers.length} emisores ` +
    `(BVC: ${bvcCount}, Yahoo: ${yahooCount}, Previos: ${keptPreviousCount})`
  );
}

main().catch(err => {
  console.error('[FATAL]', err);
  process.exit(1);
});
