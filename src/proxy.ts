/**
 * Proxy de DEDALO (antes middleware en Next.js 15)
 *
 * Verifica la autenticación cuando la puerta corpauth está activa.
 * - Rutas públicas: /api/health, /api/auth/*, /_next/*, ficheros estáticos
 * - Rutas protegidas: todo lo demás
 *
 * Si no hay sesión válida:
 * - Navegación de página (GET sin /api): 302 a /api/auth/entrar?volver=path
 * - API calls: 401 JSON
 */

import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { jwtVerify } from 'jose'

/**
 * Decide si la puerta está activa sin leer ficheros (solo env vars)
 */
function isPuertaActiva(): boolean {
  return !!(process.env.DEDALO_ACCESO || process.env.DEDALO_ACCESO_CONF)
}

/**
 * Verifica si una ruta es pública (no requiere autenticación)
 */
function isPublicPath(pathname: string): boolean {
  // Rutas de autenticación
  if (pathname.startsWith('/api/auth/')) return true

  // Health check
  if (pathname === '/api/health') return true

  // Next.js internal
  if (pathname.startsWith('/_next/')) return true

  // Static files
  if (pathname.startsWith('/static/')) return true

  // Assets comunes
  if (
    pathname.match(/\.(ico|png|jpg|jpeg|svg|gif|webp|woff|woff2|ttf|css|js)$/)
  ) {
    return true
  }

  return false
}

/**
 * Verifica la cookie de sesión con jose
 */
async function verifySession(request: NextRequest): Promise<boolean> {
  const cookie = request.cookies.get('dedalo_sesion')
  if (!cookie?.value) return false

  const secret = process.env.DEDALO_SESSION_SECRET
  if (!secret) return false

  try {
    const secretKey = new TextEncoder().encode(secret)
    await jwtVerify(cookie.value, secretKey)
    return true
  } catch {
    return false
  }
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl

  // Si la puerta NO está activa, dejar pasar todo
  if (!isPuertaActiva()) {
    return NextResponse.next()
  }

  // Permitir rutas públicas sin verificación
  if (isPublicPath(pathname)) {
    return NextResponse.next()
  }

  // Verificar sesión
  const hasValidSession = await verifySession(request)

  if (hasValidSession) {
    return NextResponse.next()
  }

  // Sin sesión válida
  const isApiRoute = pathname.startsWith('/api/')

  if (isApiRoute) {
    // API routes: responder 401 JSON
    return NextResponse.json(
      { error: 'No autenticado', message: 'Sesión requerida' },
      { status: 401 }
    )
  } else {
    // Páginas: redirigir a /api/auth/entrar?volver=pathname
    // Evitar bucle de redirección (si ya estamos en /api/auth/entrar)
    if (pathname.startsWith('/api/auth/entrar')) {
      return NextResponse.next()
    }

    const entrarUrl = new URL('/api/auth/entrar', request.url)
    entrarUrl.searchParams.set('volver', pathname)

    return NextResponse.redirect(entrarUrl)
  }
}

// Configuración del matcher: aplicar a todas las rutas excepto las estáticas de Next
// (el proxy ya filtra las públicas internamente, pero esto optimiza el edge)
export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization)
     * - favicon.ico, sitemap.xml, robots.txt
     */
    '/((?!_next/static|_next/image|favicon.ico|sitemap.xml|robots.txt).*)',
  ],
}
