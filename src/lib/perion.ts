const TOKEN_URL = 'https://search-auth.perion.com/oauth/token'
const API_BASE = 'https://search-api.perion.com/api/io'

let cachedToken: { token: string; expiresAt: number } | null = null

async function getPerionToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt - 60_000) {
    return cachedToken.token
  }

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: process.env.PERION_CLIENT_ID!,
      client_secret: process.env.PERION_CLIENT_SECRET!,
      audience: 'codefuel-api',
    }),
  })

  if (!res.ok) throw new Error(`Perion auth error: ${res.status} ${await res.text()}`)
  const data = await res.json()
  cachedToken = {
    token: data.access_token,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
  }
  return cachedToken.token
}

export interface PerionRow {
  date: string
  hour?: number
  country_code: string
  asset_gid: string
  device: string
  channel: string
  source_platform: string
  wallet?: string
  revenue: number
  ad_clicks: number
  sessions: number
  ctr: number
  coverage_io: number
  rpc?: number
  rpm?: number
}

const BREAKDOWNS = 'date,country_code,asset_gid,device,channel,source_platform'
const METRICS = 'revenue,ad_clicks,ctr,coverage_io,sessions'

async function perionFetch(endpoint: string, startDate: string, endDate: string): Promise<PerionRow[]> {
  const token = await getPerionToken()
  const params = new URLSearchParams({
    start_date: startDate,
    end_date: endDate,
    breakdowns: endpoint === 'getHourlyPerformanceData' ? `${BREAKDOWNS},hour` : BREAKDOWNS,
    metrics: METRICS,
    format: 'json',
  })
  const url = `${API_BASE}/${endpoint}?${params}`
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) throw new Error(`Perion API error: ${res.status} ${await res.text()}`)
  return res.json()
}

export async function fetchPerionDaily(startDate: string, endDate?: string): Promise<PerionRow[]> {
  return perionFetch('getDailyPerformanceData', startDate, endDate ?? startDate)
}

export async function fetchPerionHourly(startDate: string, endDate?: string): Promise<PerionRow[]> {
  return perionFetch('getHourlyPerformanceData', startDate, endDate ?? startDate)
}
