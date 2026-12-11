#!/usr/bin/env node
/**
 * Backfill Nexify daily+hourly data from 2026-07-31 to 2026-12-10
 * Run: node scripts/backfill-nexify-full.mjs
 */
import postgres from 'postgres'
import { readFileSync } from 'fs'

// Load env
const envFile = readFileSync('.env.local', 'utf8')
const env = {}
for (const line of envFile.split('\n')) {
  const m = line.match(/^([^#=]+)=(.*)$/)
  if (m) env[m[1].trim()] = m[2].trim()
}

const sql = postgres(env.DATABASE_URL, { ssl: 'require', max: 1, idle_timeout: 20, connect_timeout: 10 })

const CLIENT_ID = env.NEXIFY_CLIENT_ID || '0000277'
const TS = env.NEXIFY_TS || '1751292375'
const HASH = env.NEXIFY_HASH || '9d3679f7bfff9e9af079c2eee57bb24d'
const BASE = 'https://api.nexify.io/v1/reports/nexify'

async function fetchNexify(endpoint, date) {
  const url = `${BASE}/${endpoint}?client_id=${CLIENT_ID}&ts=${TS}&hash=${HASH}&date=${date}`
  const res = await fetch(url)
  if (!res.ok) throw new Error(`API ${res.status}: ${await res.text()}`)
  return res.json()
}

function mapRows(rows, type, date) {
  return rows.map(row => ({
    job_id: null,
    provider: 'nexify',
    breakdown: type,
    report_date: row.date || date,
    report_hour: type === 'hourly' ? (row.hour != null ? row.hour : null) : null,
    config_name: row.feed || null,
    domain: row.domain || null,
    market: row.market || null,
    device: row.device_type || null,
    ads_query: row.channel || null,
    source_type: row.source_type || null,
    tq_score: row.tq_score || null,
    coverage: row.coverage ?? null,
    ctr: row.ctr ?? null,
    revenue: row.net_revenue_usd ?? 0,
    amount_eur: row.net_revenue_eur ?? 0,
    clicks: row.bidded_clicks ?? 0,
    searches: row.searches ?? 0,
    bidded_searches: row.bidded_searches ?? 0,
    bidded_results: row.bidded_results ?? 0,
    placement: null,
    raw: null,
  }))
}

function dateRange(start, end) {
  const dates = []
  const d = new Date(start)
  const e = new Date(end)
  while (d <= e) {
    dates.push(d.toISOString().split('T')[0])
    d.setDate(d.getDate() + 1)
  }
  return dates
}

const START = '2026-07-31'
const END = '2026-12-10'
const dates = dateRange(START, END)

console.log(`Backfilling ${dates.length} days: ${START} → ${END}`)

let totalDaily = 0, totalHourly = 0, errors = 0

for (const date of dates) {
  for (const type of ['daily', 'hourly']) {
    try {
      const endpoint = type === 'daily' ? 'yahoo_daily' : 'yahoo_hourly_fast'
      const rows = await fetchNexify(endpoint, date)

      if (rows.length === 0) {
        console.log(`  ${date} ${type}: 0 rows (skip)`)
        continue
      }

      const toInsert = mapRows(rows, type, date)

      // Delete existing + insert
      await sql`DELETE FROM report_data WHERE provider='nexify' AND breakdown=${type} AND report_date=${date}`

      // Insert in batches of 500
      for (let i = 0; i < toInsert.length; i += 500) {
        await sql`INSERT INTO report_data ${sql(toInsert.slice(i, i + 500))}`
      }

      // Track
      await sql`
        INSERT INTO nexify_fetches (date, breakdown, status, records)
        VALUES (${date}, ${type}, 'SUCCESS', ${rows.length})
        ON CONFLICT (date, breakdown) DO UPDATE
          SET status='SUCCESS', records=${rows.length}, fetched_at=NOW()
      `

      if (type === 'daily') totalDaily += rows.length
      else totalHourly += rows.length

      console.log(`  ${date} ${type}: ${rows.length} rows`)
    } catch (e) {
      errors++
      console.error(`  ${date} ${type} ERROR: ${e.message}`)
    }
  }

  // Small delay to avoid rate limiting
  await new Promise(r => setTimeout(r, 200))
}

console.log(`\nDone! Daily: ${totalDaily} rows, Hourly: ${totalHourly} rows, Errors: ${errors}`)
await sql.end()
