import postgres from 'postgres';

const sql = postgres('postgresql://guepard_postgres_user:QbrcQY97l~CZ@quick-moon-g41vky.us-west-aws.db.guepard.run:24850/postgres?sslmode=require', { max: 1 });

// 1. Check what indexes exist on traces
console.log('=== Indexes on traces ===');
const indexes = await sql`
  SELECT indexname, indexdef
  FROM pg_indexes
  WHERE tablename = 'traces'
  ORDER BY indexname
`;
for (const idx of indexes) console.log(idx.indexname + ':', idx.indexdef);

// 2. Count rows
const [{ total }] = await sql`SELECT COUNT(*) AS total FROM traces`;
console.log('\n=== Row counts ===');
console.log('traces:', total);
const [{ steps_total }] = await sql`SELECT COUNT(*) AS steps_total FROM trace_steps`;
console.log('trace_steps:', steps_total);

// 3. EXPLAIN the dashboard query (with a representative api_key)
const [{ api_key }] = await sql`SELECT api_key FROM traces LIMIT 1`;
console.log('\n=== EXPLAIN dashboard list query ===');
const plan = await sql`
  EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT)
  SELECT * FROM traces
  WHERE api_key = ${api_key}
    AND started_at >= NOW() - INTERVAL '14 days'
  ORDER BY started_at DESC
  LIMIT 50
`;
for (const row of plan) console.log(Object.values(row)[0]);

// 4. EXPLAIN the steps query
console.log('\n=== EXPLAIN trace_steps query ===');
const traceIds = (await sql`SELECT id FROM traces WHERE api_key = ${api_key} LIMIT 50`).map(r => r.id);
const stepsPlan = await sql`
  EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT)
  SELECT * FROM trace_steps
  WHERE trace_id = ANY(${sql.array(traceIds)})
  ORDER BY trace_id, sequence ASC
`;
for (const row of stepsPlan) console.log(Object.values(row)[0]);

await sql.end();
