#!/usr/bin/env node
/**
 * Popula (de forma idempotente) os 20 produtos oficiais do Catalogo Doce Luz
 * com suas imagens em /assets/catalogo/*.jpg e os 2 catalogos publicados no PostgreSQL (Neon).
 *
 * Nao cria clientes ficticios, pedidos nem lancamentos financeiros.
 * Uso: npm run db:seed:catalog
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV_PATH = path.join(ROOT_DIR, '.env');

if (fs.existsSync(ENV_PATH) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(ENV_PATH);
}

const OFFICIAL_PRODUCTS = [
  // 1. Lembrancinhas Artesanais
  {
    sku: 'DL-LEM-URS-01',
    name: 'Ursinhos',
    description: 'Vela artesanal delicada, ideal para maternidade e cha de bebe.',
    category: 'Lembrancinhas Artesanais',
    unit: 'UN',
    cost_price: 2.8,
    sale_price: 8.0,
    stock_qty: 60,
    min_stock_qty: 15,
    image_url: '/assets/catalogo/ursinhos.jpg',
  },
  {
    sku: 'DL-LEM-ANJ-01',
    name: 'Anjinhos - Modelo 1',
    description: 'Vela perfeita para batizados, primeira eucaristia e celebracoes.',
    category: 'Lembrancinhas Artesanais',
    unit: 'UN',
    cost_price: 3.5,
    sale_price: 10.0,
    stock_qty: 50,
    min_stock_qty: 12,
    image_url: '/assets/catalogo/anjinhos-modelo-1.jpg',
  },
  {
    sku: 'DL-LEM-SAG-01',
    name: 'Sagrada Familia',
    description: 'Peca artesanal simbolizando protecao, fe e acolhimento.',
    category: 'Lembrancinhas Artesanais',
    unit: 'UN',
    cost_price: 7.2,
    sale_price: 20.0,
    stock_qty: 35,
    min_stock_qty: 8,
    image_url: '/assets/catalogo/sagrada-familia.jpg',
  },
  // 2. Flores e Formas
  {
    sku: 'DL-FLR-ROS-01',
    name: 'Rosas',
    description: 'Petalas esculpidas com representatividade.',
    category: 'Flores e Formas',
    unit: 'UN',
    cost_price: 3.4,
    sale_price: 10.0,
    stock_qty: 45,
    min_stock_qty: 10,
    image_url: '/assets/catalogo/rosas.jpg',
  },
  {
    sku: 'DL-FLR-PEO-01',
    name: 'Peonias',
    description: 'Vela volumosa e sofisticada para decoracao.',
    category: 'Flores e Formas',
    unit: 'UN',
    cost_price: 4.2,
    sale_price: 12.0,
    stock_qty: 40,
    min_stock_qty: 10,
    image_url: '/assets/catalogo/peonias.jpg',
  },
  {
    sku: 'DL-FLR-LOT-01',
    name: 'Flor de Lotus',
    description: 'Simbolo de paz e harmonia em camadas.',
    category: 'Flores e Formas',
    unit: 'UN',
    cost_price: 3.5,
    sale_price: 10.0,
    stock_qty: 40,
    min_stock_qty: 10,
    image_url: '/assets/catalogo/flor-de-lotus.jpg',
  },
  {
    sku: 'DL-FLR-CAC-01',
    name: 'Cactos',
    description: 'Design moderno e charmoso para ambientes.',
    category: 'Flores e Formas',
    unit: 'UN',
    cost_price: 3.4,
    sale_price: 10.0,
    stock_qty: 36,
    min_stock_qty: 8,
    image_url: '/assets/catalogo/cactos.jpg',
  },
  {
    sku: 'DL-FLR-SUC-01',
    name: 'Suculentas',
    description: 'Detalhes naturais delicados para presentear.',
    category: 'Flores e Formas',
    unit: 'UN',
    cost_price: 3.4,
    sale_price: 10.0,
    stock_qty: 38,
    min_stock_qty: 8,
    image_url: '/assets/catalogo/suculentas.jpg',
  },
  {
    sku: 'DL-FLR-MRO-01',
    name: 'Mini Rosa',
    description: 'Mesma elegancia e representatividade, ideal para brindes.',
    category: 'Flores e Formas',
    unit: 'UN',
    cost_price: 2.1,
    sale_price: 6.0,
    stock_qty: 80,
    min_stock_qty: 20,
    image_url: '/assets/catalogo/mini-rosa.jpg',
  },
  // 3. Colecao Especial de Natal
  {
    sku: 'DL-NAT-PNO-01',
    name: 'Papai Noel',
    description: 'Vela natalina artesanal com acabamento delicado.',
    category: 'Colecao Especial de Natal',
    unit: 'UN',
    cost_price: 3.6,
    sale_price: 10.0,
    stock_qty: 42,
    min_stock_qty: 10,
    image_url: '/assets/catalogo/papai-noel.jpg',
  },
  {
    sku: 'DL-NAT-PNP-01',
    name: 'Papai Noel + Pinheirinho',
    description: 'Dupla encantadora para decorar a mesa ou presentear.',
    category: 'Colecao Especial de Natal',
    unit: 'KIT',
    cost_price: 7.4,
    sale_price: 20.0,
    stock_qty: 30,
    min_stock_qty: 8,
    image_url: '/assets/catalogo/papai-noel-pinheirinho.jpg',
  },
  {
    sku: 'DL-NAT-PNS-01',
    name: 'Pinheirinho + Sagrada Familia',
    description: 'Combinacao especial unindo tradicao, fe e luz.',
    category: 'Colecao Especial de Natal',
    unit: 'KIT',
    cost_price: 11.2,
    sale_price: 30.0,
    stock_qty: 25,
    min_stock_qty: 6,
    image_url: '/assets/catalogo/pinheirinho-sagrada-familia.jpg',
  },
  // 4. Velinhas Presenteaveis
  {
    sku: 'DL-VEL-MAR-01',
    name: 'Margaridas',
    description: 'Delicadas como a simplicidade, simbolizam pureza, alegria e novos comecos. Obs.: Valor a partir de 25 unidades.',
    category: 'Velinhas Presenteaveis',
    unit: 'UN',
    cost_price: 1.0,
    sale_price: 3.0,
    stock_qty: 150,
    min_stock_qty: 50,
    image_url: '/assets/catalogo/margaridas.jpg',
  },
  {
    sku: 'DL-VEL-TRI-01',
    name: 'Trio Delicado',
    description: 'Um mimo delicado, cheio de charme e carinho. Obs.: Valor a partir de 25 unidades.',
    category: 'Velinhas Presenteaveis',
    unit: 'UN',
    cost_price: 1.05,
    sale_price: 3.0,
    stock_qty: 140,
    min_stock_qty: 50,
    image_url: '/assets/catalogo/trio-delicado.jpg',
  },
  {
    sku: 'DL-VEL-FNA-01',
    name: 'Flor de Natal',
    description: 'Um toque de encanto e espirito natalino em cada detalhe. Obs.: Valor a partir de 25 unidades.',
    category: 'Velinhas Presenteaveis',
    unit: 'UN',
    cost_price: 0.9,
    sale_price: 2.5,
    stock_qty: 160,
    min_stock_qty: 50,
    image_url: '/assets/catalogo/flor-de-natal.jpg',
  },
  {
    sku: 'DL-VEL-MPE-01',
    name: 'Mini Peonia',
    description: 'Pequena no tamanho, gigante na delicadeza, perfeita para presentear. Obs.: Valor a partir de 25 unidades.',
    category: 'Velinhas Presenteaveis',
    unit: 'UN',
    cost_price: 1.4,
    sale_price: 4.0,
    stock_qty: 120,
    min_stock_qty: 40,
    image_url: '/assets/catalogo/mini-peonia.jpg',
  },
  {
    sku: 'DL-VEL-CFP-01',
    name: 'Circulo Florido (Tamanho P)',
    description: 'Transforma simplicidade em encanto, levando beleza e carinho para qualquer cantinho. Obs.: Valor a partir de 25 unidades.',
    category: 'Velinhas Presenteaveis',
    unit: 'UN',
    cost_price: 2.2,
    sale_price: 6.0,
    stock_qty: 90,
    min_stock_qty: 30,
    image_url: '/assets/catalogo/circulo-florido.jpg',
  },
  {
    sku: 'DL-VEL-CFG-01',
    name: 'Circulo Florido (Tamanho G)',
    description: 'Versao grande do circulo florido artesanal. Obs.: Valor a partir de 25 unidades.',
    category: 'Velinhas Presenteaveis',
    unit: 'UN',
    cost_price: 3.2,
    sale_price: 9.0,
    stock_qty: 75,
    min_stock_qty: 25,
    image_url: '/assets/catalogo/circulo-florido.jpg',
  },
  // 5. Velas de Pote e Vasinhos
  {
    sku: 'DL-POT-VEL-01',
    name: 'Velas de Potinho',
    description: 'Ideais para lembrancinhas e kits aromaticos.',
    category: 'Velas de Pote e Vasinhos',
    unit: 'UN',
    cost_price: 12.5,
    sale_price: 35.0,
    stock_qty: 32,
    min_stock_qty: 8,
    image_url: '/assets/catalogo/velas-de-potinho.jpg',
  },
  {
    sku: 'DL-POT-VAS-01',
    name: 'Vela de Vasinho',
    description: 'Recipiente artesanal decorativo reutilizavel.',
    category: 'Velas de Pote e Vasinhos',
    unit: 'UN',
    cost_price: 7.5,
    sale_price: 20.0,
    stock_qty: 34,
    min_stock_qty: 8,
    image_url: '/assets/catalogo/vela-de-vasinho.jpg',
  },
];

async function upsertCatalog(client, { slug, title, description, theme_accent, is_published, items }) {
  const existing = await client.query('SELECT id FROM catalogs WHERE slug = $1', [slug]);
  let catalogId;
  if (existing.rows.length > 0) {
    catalogId = existing.rows[0].id;
    await client.query(
      `UPDATE catalogs
          SET title = $1, description = $2, theme_accent = $3, is_published = $4, updated_at = NOW()
        WHERE id = $5`,
      [title, description, theme_accent, is_published, catalogId]
    );
  } else {
    catalogId = crypto.randomUUID();
    await client.query(
      `INSERT INTO catalogs (id, slug, title, description, theme_accent, is_published, valid_until)
       VALUES ($1, $2, $3, $4, $5, $6, NULL)`,
      [catalogId, slug, title, description, theme_accent, is_published]
    );
  }

  for (const item of items) {
    await client.query(
      `INSERT INTO catalog_items (id, catalog_id, product_id, custom_price, featured, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (catalog_id, product_id) DO UPDATE SET
         featured = EXCLUDED.featured,
         sort_order = EXCLUDED.sort_order`,
      [crypto.randomUUID(), catalogId, item.product_id, item.custom_price, item.featured, item.sort_order]
    );
  }
  return catalogId;
}

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error('[ERRO] DATABASE_URL nao definido.');
    process.exit(1);
  }

  const { default: pg } = await import('pg');
  const client = new pg.Client({
    connectionString,
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
  });

  await client.connect();
  try {
    await client.query('BEGIN');

    const productIdsBySku = new Map();
    let inserted = 0;
    let updated = 0;

    for (const p of OFFICIAL_PRODUCTS) {
      const existing = await client.query('SELECT id FROM products WHERE sku = $1', [p.sku]);
      if (existing.rows.length > 0) {
        const id = existing.rows[0].id;
        await client.query(
          `UPDATE products
              SET name = $1, description = $2, category = $3, unit = $4,
                  cost_price = $5, sale_price = $6, image_url = $7, is_active = TRUE, updated_at = NOW()
            WHERE id = $8`,
          [p.name, p.description, p.category, p.unit, p.cost_price, p.sale_price, p.image_url, id]
        );
        productIdsBySku.set(p.sku, id);
        updated += 1;
      } else {
        const id = crypto.randomUUID();
        await client.query(
          `INSERT INTO products (id, sku, name, description, category, unit, cost_price, sale_price, stock_qty, min_stock_qty, image_url, is_active)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, TRUE)`,
          [id, p.sku, p.name, p.description, p.category, p.unit, p.cost_price, p.sale_price, p.stock_qty, p.min_stock_qty, p.image_url]
        );
        productIdsBySku.set(p.sku, id);
        inserted += 1;
      }
    }

    // Catalogo 1: Catalogo Oficial Doce Luz (todos os 20 produtos)
    const featuredSkus = new Set(['DL-LEM-SAG-01', 'DL-FLR-PEO-01', 'DL-NAT-PNS-01', 'DL-POT-VEL-01']);
    await upsertCatalog(client, {
      slug: 'catalogo-oficial-doce-luz',
      title: 'Catalogo Oficial Doce Luz - Velas Aromaticas',
      description:
        'Velas decorativas e aromaticas artesanais. Personalize modelos e cores para sua ocasiao. Pedidos acima de 10 unidades iguais tem valor especial.',
      theme_accent: '#B45309',
      is_published: true,
      items: OFFICIAL_PRODUCTS.map((p, idx) => ({
        product_id: productIdsBySku.get(p.sku),
        custom_price: null,
        featured: featuredSkus.has(p.sku),
        sort_order: idx,
      })),
    });

    // Catalogo 2: Colecao Especial de Natal
    const natalSkus = ['DL-NAT-PNO-01', 'DL-NAT-PNP-01', 'DL-NAT-PNS-01', 'DL-VEL-FNA-01'];
    await upsertCatalog(client, {
      slug: 'colecao-especial-de-natal',
      title: 'Colecao Especial de Natal',
      description: 'Pecas artesanais para iluminar as festas de fim de ano.',
      theme_accent: '#9F1239',
      is_published: true,
      items: natalSkus.map((sku, idx) => ({
        product_id: productIdsBySku.get(sku),
        custom_price: null,
        featured: idx < 3,
        sort_order: idx,
      })),
    });

    await client.query('COMMIT');
    console.log(
      `[SUCESSO] Catalogo sincronizado no PostgreSQL: ${inserted} produto(s) inserido(s), ${updated} atualizado(s), 2 catalogos publicados.`
    );
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error(`[ERRO] Falha ao popular catalogo: ${err?.message || err}`);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}

await main();
