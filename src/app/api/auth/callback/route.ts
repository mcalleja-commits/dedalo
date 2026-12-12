/**
 * GET /api/auth/callback?auth_token=...&volver=...
 *
 * 1. Valida el auth_token contra corpauth POST /auth/api/validate
 * 2. Aplica la política de acceso (abierto, propio, corpauth)
 * 3. Crea la cookie de sesión JWT
 * 4. Redirige al path volver (saneado)
 *
 * En caso de error, responde con HTML simple de "No se ha podido entrar"
 */

import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { getAccesoConfig, validarAcceso } from '@/lib/auth/config'
import { setSessionCookie } from '@/lib/auth/session'

export const runtime = 'nodejs'

interface CorpauthUser {
  email: string
  name: string
  id: string
}

interface CorpauthValidateResponse {
  success: boolean
  user?: CorpauthUser
  access?: boolean
  app?: {
    registered: boolean
  }
}

/**
 * Sanea el path de volver
 */
function sanitizeVolverPath(volver: string | null): string {
  if (!volver) return '/studio'
  const path = volver.trim()
  if (!path.startsWith('/')) return '/studio'
  if (path.includes('://')) return '/studio'
  return path
}

/**
 * Llama a corpauth para validar el token
 */
async function validateWithCorpauth(
  corpauthUrl: string,
  authToken: string,
  aplicacion: string,
  acceso: 'abierto' | 'corpauth' | 'propio'
): Promise<CorpauthValidateResponse> {
  // Solo añadir ?app= si la política es corpauth
  const url =
    acceso === 'corpauth'
      ? `${corpauthUrl}/auth/api/validate?app=${encodeURIComponent(aplicacion)}`
      : `${corpauthUrl}/auth/api/validate`

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${authToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({}),
    signal: AbortSignal.timeout(10000), // timeout 10s
  })

  if (!response.ok) {
    throw new Error(`corpauth validación falló: ${response.status}`)
  }

  return response.json()
}

/**
 * Genera una página de error HTML simple
 */
function errorPage(mensaje: string, detalles?: string): Response {
  const html = `
<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Error de acceso — Dedalo</title>
  <style>
    body {
      font-family: system-ui, -apple-system, sans-serif;
      max-width: 600px;
      margin: 100px auto;
      padding: 2rem;
      text-align: center;
    }
    h1 { color: #ef4444; }
    p { color: #666; margin: 1rem 0; }
    a {
      display: inline-block;
      margin-top: 2rem;
      padding: 0.5rem 1.5rem;
      background: #3b82f6;
      color: white;
      text-decoration: none;
      border-radius: 0.25rem;
    }
    a:hover { background: #2563eb; }
    .detalle {
      margin-top: 2rem;
      padding: 1rem;
      background: #fef2f2;
      border-radius: 0.25rem;
      font-size: 0.875rem;
      color: #991b1b;
    }
  </style>
</head>
<body>
  <h1>No se ha podido entrar</h1>
  <p>${mensaje}</p>
  ${detalles ? `<div class="detalle">${detalles}</div>` : ''}
  <a href="/api/auth/salir">Volver</a>
</body>
</html>
  `

  return new Response(html, {
    status: 403,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  })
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

  // Leer parámetros
  const authToken = request.nextUrl.searchParams.get('auth_token')
  const volverParam = request.nextUrl.searchParams.get('volver')
  const volverPath = sanitizeVolverPath(volverParam)

  if (!authToken) {
    return errorPage(
      'Falta el token de autenticación.',
      'corpauth no devolvió auth_token'
    )
  }

  try {
    // Validar con corpauth
    const validationResult = await validateWithCorpauth(
      config.corpauth,
      authToken,
      config.aplicacion,
      config.acceso
    )

    if (!validationResult.success || !validationResult.user) {
      return errorPage(
        'La validación con corpauth falló.',
        'El token no es válido o expiró.'
      )
    }

    const user = validationResult.user

    // Normalizar correo a minúsculas
    const correo = user.email.toLowerCase()

    // Validar acceso según política
    const accesoResult = validarAcceso(
      correo,
      config,
      validationResult.access
    )

    if (!accesoResult.ok) {
      // Distinguir si es porque la app no está registrada en corpauth
      if (
        config.acceso === 'corpauth' &&
        validationResult.app?.registered === false
      ) {
        return errorPage(
          'La aplicación Dedalo no está dada de alta en corpauth.',
          'Avisa a Sistemas para que la registren.'
        )
      }

      return errorPage(
        'No tienes acceso a Dedalo.',
        accesoResult.razon || 'Política de acceso no cumplida.'
      )
    }

    // Crear sesión
    const persona = {
      correo,
      nombre: user.name,
      login: correo.split('@')[0], // login = parte antes del @
      id: user.id,
    }

    const cookiesStore = await cookies()
    await setSessionCookie(cookiesStore, persona, config.horas)

    // Redirigir al volver
    return NextResponse.redirect(new URL(volverPath, request.url))
  } catch (err) {
    console.error('Error en /api/auth/callback:', err)
    return errorPage(
      'Error al validar con corpauth.',
      err instanceof Error ? err.message : String(err)
    )
  }
}
