/**
 * GET /api/auth/entrar?volver=<path>
 *
 * Redirige a corpauth /auth/login con returnUrl en base64.
 * Si la puerta está desactivada, redirige directo a /studio.
 */

import { NextRequest, NextResponse } from 'next/server'
import { getAccesoConfig } from '@/lib/auth/config'

export const runtime = 'nodejs'

/**
 * Obtiene la URL base de DEDALO desde env o de la request
 */
function getBaseUrl(request: NextRequest): string {
  if (process.env.DEDALO_BASE_URL) {
    return process.env.DEDALO_BASE_URL
  }

  // Derivar de headers
  const protocol = request.headers.get('x-forwarded-proto') || 'http'
  const host = request.headers.get('host') || 'localhost:3000'
  return `${protocol}://${host}`
}

/**
 * Sanea y valida que el path de volver sea interno (no URL absoluta externa)
 */
function sanitizeVolverPath(volver: string | null): string {
  if (!volver) return '/studio'

  // Limpiar espacios y asegurar que empieza con /
  const path = volver.trim()
  if (!path.startsWith('/')) return '/studio'

  // Evitar URL absolutas (protocolo://)
  if (path.includes('://')) return '/studio'

  return path
}

export async function GET(request: NextRequest) {
  const configState = getAccesoConfig()

  // Si la puerta está inactiva, redirigir directo a /studio
  if (configState.estado === 'inactiva') {
    return NextResponse.redirect(new URL('/studio', request.url))
  }

  // Si la config es inválida, error 503
  if (configState.estado === 'invalida') {
    return new Response('Configuración de acceso no válida, avisa a Sistemas', {
      status: 503,
    })
  }

  const { config } = configState

  // Leer y sanear el path de retorno
  const volverParam = request.nextUrl.searchParams.get('volver')
  const volverPath = sanitizeVolverPath(volverParam)

  // Construir la returnUrl completa: BASE/api/auth/callback?volver=PATH
  const baseUrl = getBaseUrl(request)
  const returnUrl = `${baseUrl}/api/auth/callback?volver=${encodeURIComponent(volverPath)}`

  // Codificar returnUrl en base64 (corpauth lo espera así)
  const returnUrlB64 = Buffer.from(returnUrl).toString('base64')

  // Construir URL de corpauth
  const corpauthUrl = `${config.corpauth}/auth/login?return_to=${returnUrlB64}`

  return NextResponse.redirect(corpauthUrl)
}
