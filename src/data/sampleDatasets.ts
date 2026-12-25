import type { DataRow, LoadedDataset } from '../engine/types';

function createRng(seed: number) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export interface SampleDatasetInfo {
  id: string;
  name: string;
  description: string;
  formatLabel: string;
  rowCount: number;
  build: () => LoadedDataset;
}

function buildEcommerceOrders(): LoadedDataset {
  const rng = createRng(4207);
  const firstNames = ['Elena', 'Marcus', 'Priya', 'Noah', 'Sora', 'Lucas', 'Hana', 'Devon', 'Claire', 'Mateo', 'Mei', 'Owen'];
  const lastNames = ['Vance', 'Patel', 'Okafor', 'Lindholm', 'Tanaka', 'Morales', 'Kowalski', 'Brooks', 'Chen', 'Reyes'];
  const categories = ['Electronics', '  electronics ', 'ELECTRONICS', 'Home & Kitchen', 'home & kitchen  ', 'Apparel', 'APPAREL', 'Stationery', 'Outdoor  Gear'];
  const regions = ['North', '  north', 'SOUTH', 'West', 'East ', 'east'];
  const statusList = ['Shipped', 'delivered', 'DELIVERED', 'Pending', '  pending ', 'Cancelled'];
  const expressFlags = ['yes', 'YES', 'true', '1', 'no', 'NO', 'false', '0', 'Y', 'N'];

  const columns = ['order_id', 'order_date', 'customer_name', 'category', 'region', 'quantity', 'unit_price', 'express_shipping', 'status', 'notes'];
  const rows: DataRow[] = [];

  for (let i = 1; i <= 140; i++) {
    const fn = firstNames[Math.floor(rng() * firstNames.length)];
    const ln = lastNames[Math.floor(rng() * lastNames.length)];
    const nameVariant = rng() < 0.28 ? `  ${fn}  ${ln.toLowerCase()} ` : rng() < 0.2 ? `${fn.toUpperCase()} ${ln.toUpperCase()}` : `${fn} ${ln}`;

    const month = 1 + Math.floor(rng() * 11);
    const day = 1 + Math.floor(rng() * 27);
    const mm = String(month).padStart(2, '0');
    const dd = String(day).padStart(2, '0');
    let dateStr: string | null = `2025-${mm}-${dd}`;
    const dRoll = rng();
    if (dRoll < 0.22) dateStr = `${mm}/${dd}/2025`;
    else if (dRoll < 0.36) dateStr = `${dd}-${mm}-2025`;
    else if (dRoll < 0.42) dateStr = 'N/A';
    else if (dRoll < 0.45) dateStr = 'invalid-date';
    else if (dRoll < 0.49) dateStr = null;

    const cat = categories[Math.floor(rng() * categories.length)];
    const reg = rng() < 0.08 ? 'null' : rng() < 0.05 ? null : regions[Math.floor(rng() * regions.length)];

    const rawQty = 1 + Math.floor(rng() * 12);
    let qty: string | number | null = String(rawQty);
    const qRoll = rng();
    if (qRoll < 0.09) qty = null;
    else if (qRoll < 0.13) qty = 'TBD';
    else if (qRoll < 0.16) qty = 'two';

    const rawPrice = Math.round((14 + rng() * 480) * 100) / 100;
    let price: string | number | null = `$${rawPrice.toFixed(2)}`;
    const pRoll = rng();
    if (pRoll < 0.2) price = `USD ${rawPrice.toFixed(2)}`;
    else if (pRoll < 0.34) price = rawPrice >= 1000 ? `$${rawPrice.toLocaleString()}` : `${rawPrice.toFixed(2)}`;
    else if (pRoll < 0.41) price = null;
    else if (pRoll < 0.45) price = '-';
    else if (pRoll < 0.48) price = 'free?';

    const express = rng() < 0.07 ? null : expressFlags[Math.floor(rng() * expressFlags.length)];
    const status = rng() < 0.06 ? '  unknown ' : statusList[Math.floor(rng() * statusList.length)];
    const notes = rng() < 0.65 ? null : rng() < 0.5 ? '  left at front door ' : 'Gift wrap requested';

    const row: DataRow = {
      order_id: `ORD-${String(1000 + i)}`,
      order_date: dateStr,
      customer_name: nameVariant,
      category: cat,
      region: reg,
      quantity: qty,
      unit_price: price,
      express_shipping: express,
      status,
      notes,
    };
    rows.push(row);

    // Inject deterministic exact duplicate rows
    if (i % 19 === 0) {
      rows.push({ ...row });
    }
  }

  return {
    id: 'sample_ecommerce_orders',
    name: 'ecommerce_orders.csv',
    sourceFormat: 'sample',
    columns,
    rows,
    loadedAt: Date.now(),
  };
}

function buildCustomerRoster(): LoadedDataset {
  const rng = createRng(9131);
  const companies = ['Northwind Labs', '  helios retail', 'SOLSTICE BIO', 'Harbor Freight Co', 'Cedar & Pine', 'Vertex Media', 'Kestrel Systems', 'Bramwell Foods'];
  const plans = ['Enterprise', 'enterprise ', 'GROWTH', 'growth', 'Starter', '  starter  '];
  const countries = ['United States', 'USA', 'US', 'Canada', '  canada ', 'United Kingdom', 'Germany', 'GERMANY'];
  const activeFlags = ['true', 'True', 'YES', '1', 'false', 'No', '0'];

  const columns = ['account_id', 'company', 'plan_tier', 'country', 'signup_date', 'seats', 'monthly_mrr', 'is_active'];
  const rows: DataRow[] = [];

  for (let i = 1; i <= 110; i++) {
    const comp = companies[Math.floor(rng() * companies.length)];
    const plan = rng() < 0.09 ? 'N/A' : plans[Math.floor(rng() * plans.length)];
    const country = rng() < 0.07 ? null : countries[Math.floor(rng() * countries.length)];

    const year = 2023 + Math.floor(rng() * 3);
    const month = String(1 + Math.floor(rng() * 12)).padStart(2, '0');
    const day = String(1 + Math.floor(rng() * 28)).padStart(2, '0');
    let signup: string | null = `${year}-${month}-${day}`;
    if (rng() < 0.25) signup = `${month}/${day}/${year}`;
    else if (rng() < 0.08) signup = null;

    const seats: string | null = rng() < 0.11 ? null : rng() < 0.05 ? 'unknown' : String(2 + Math.floor(rng() * 85));
    const mrrNum = Math.round((199 + rng() * 4800) * 100) / 100;
    const mrr: string | null = rng() < 0.1 ? '-' : rng() < 0.5 ? `$${mrrNum.toLocaleString('en-US', { minimumFractionDigits: 2 })}` : `${mrrNum.toFixed(2)}`;
    const active = rng() < 0.06 ? '' : activeFlags[Math.floor(rng() * activeFlags.length)];

    const row: DataRow = {
      account_id: `ACC-${String(500 + i)}`,
      company: comp,
      plan_tier: plan,
      country,
      signup_date: signup,
      seats,
      monthly_mrr: mrr,
      is_active: active,
    };
    rows.push(row);

    if (i % 16 === 0) {
      rows.push({ ...row });
    }
  }

  return {
    id: 'sample_customer_roster',
    name: 'customer_roster.json',
    sourceFormat: 'sample',
    columns,
    rows,
    loadedAt: Date.now(),
  };
}

export const SAMPLE_DATASETS: SampleDatasetInfo[] = [
  {
    id: 'ecommerce_orders',
    name: 'E-Commerce Orders',
    description: 'Mixed date formats, currency strings, duplicate orders, inconsistent casing, whitespace, and placeholder nulls.',
    formatLabel: 'CSV · 147 rows · 10 columns',
    rowCount: 147,
    build: buildEcommerceOrders,
  },
  {
    id: 'customer_roster',
    name: 'SaaS Customer Roster',
    description: 'Currency MRR values, boolean variants, missing seat counts, signup date strings, and duplicate account rows.',
    formatLabel: 'JSON · 116 rows · 8 columns',
    rowCount: 116,
    build: buildCustomerRoster,
  },
];
