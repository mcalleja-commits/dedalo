/**
 * GET /api/health
 *
 * Health check endpoint (siempre público, sin autenticación)
 */

import { NextResponse } from 'next/server'

export const runtime = 'nodejs'

export async function GET() {
  return NextResponse.json({ status: 'ok', timestamp: new Date().toISOString() })
}
