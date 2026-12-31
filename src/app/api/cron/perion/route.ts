import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual } from 'crypto'
import { fetchPerionDaily, fetchPerionHourly } from '@/lib/perion'
import sql from '@/lib/db'

function safeCompare(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  return timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

function todayStr() {
  return new Date().toISOString().split('T')[0]
}

function yesterdayStr() {
  const d = new Date()
  d.setDate(d.getDate() - 1)
  return d.toISOString().split('T')[0]
}

// GET /api/cron/perion?date=today|yesterday|YYYY-MM-DD&breakdown=daily|hourly|both&secret=...
export async function GET(req: NextRequest) {
  const auth = req.headers.get('authorization') ?? ''
  const secret = req.nextUrl.searchParams.get('secret')
  const envSecret = process.env.CRON_SECRET?.trim()
  if (!envSecret) {
    return NextResponse.json({ error: 'CRON_SECRET not configured' }, { status: 500 })
  }
  const headerMatch = auth.startsWith('Bearer ') && safeCompare(auth.slice(7), envSecret)
  const paramMatch = !!secret && safeCompare(secret.trim(), envSecret)
  if (!headerMatch && !paramMatch) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const rawDate = req.nextUrl.searchParams.get('date') ?? 'today'
  const date = rawDate === 'yesterday' ? yesterdayStr() : rawDate === 'today' ? todayStr() : rawDate
  const breakdown = req.nextUrl.searchParams.get('breakdown') ?? 'both'

  const log: string[] = []

  async function runBreakdown(type: 'daily' | 'hourly') {
    try {
      const [existing] = await sql`
        SELECT id FROM perion_fetches
        WHERE date = ${date} AND breakdown = ${type}
      `

      // For daily: only re-fetch if no record (daily data is final)
      // For hourly: always re-fetch (intraday data keeps updating)
      if (type === 'daily' && existing) {
        log.push(`perion daily ${date} already fetched (${existing.id}), skipping`)
        return
      }

      const rows = type === 'daily'
        ? await fetchPerionDaily(date)
        : await fetchPerionHourly(date)

      if (rows.length === 0) {
        log.push(`perion ${type} ${date}: 0 rows (data not available yet)`)
        return
      }

      const toInsert = rows.map((row) => ({
        job_id: null,
        provider: 'perion',
        breakdown: type,
        report_date: row.date || date,
        report_hour: type === 'hourly' ? (row.hour != null ? row.hour : null) : null,
        config_name: row.asset_gid || null,
        domain: null,
        market: row.country_code || null,
        device: row.device || null,
        ads_query: row.channel || null,
        source_type: row.source_platform || null,
        tq_score: null,
        coverage: row.coverage_io ?? null,
        ctr: row.ctr ?? null,
        revenue: row.revenue ?? 0,
        amount_eur: 0,
        clicks: row.ad_clicks ?? 0,
        searches: row.sessions ?? 0,
        bidded_searches: 0,
        bidded_results: 0,
        placement: null,
        raw: null,
      }))

      // Delete previous data for this date+breakdown+provider before re-inserting
      await sql`
        DELETE FROM report_data
        WHERE provider = 'perion' AND breakdown = ${type} AND report_date = ${date}
      `
      await sql`INSERT INTO report_data ${sql(toInsert)}`

      // Upsert fetch tracking
      await sql`
        INSERT INTO perion_fetches (date, breakdown, status, records)
        VALUES (${date}, ${type}, 'SUCCESS', ${rows.length})
        ON CONFLICT (date, breakdown) DO UPDATE
          SET status = 'SUCCESS', records = ${rows.length}, fetched_at = NOW()
      `

      log.push(`perion ${type} ${date}: ${rows.length} rows inserted`)
    } catch (e) {
      log.push(`perion ${type} ${date} error: ${String(e)}`)
    }
  }

  if (breakdown === 'daily' || breakdown === 'both') await runBreakdown('daily')
  if (breakdown === 'hourly' || breakdown === 'both') await runBreakdown('hourly')

  return NextResponse.json({ ok: true, date, log })
}
