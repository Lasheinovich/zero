import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"

// In-memory store for rate limiting
// In production, use Redis or another distributed store
const rateLimitStore: Record<string, { count: number; resetTime: number }> = {}

// Rate limit configuration
const RATE_LIMIT_MAX = 100 // Maximum requests per window
const RATE_LIMIT_WINDOW_MS = 60 * 1000 // 1 minute window

export function middleware(request: NextRequest) {
  const response = NextResponse.next()

  // Skip rate limiting for static assets
  if (
    request.nextUrl.pathname.startsWith("/_next") ||
    request.nextUrl.pathname.startsWith("/static") ||
    request.nextUrl.pathname.startsWith("/favicon.ico")
  ) {
    return response
  }

  // Apply security headers to all responses
  response.headers.set("X-Content-Type-Options", "nosniff")
  response.headers.set("X-Frame-Options", "DENY")
  response.headers.set("X-XSS-Protection", "1; mode=block")
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin")
  response.headers.set(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https://*.vercel-insights.com https://*.supabase.co",
  )

  // Apply rate limiting for API routes
  if (request.nextUrl.pathname.startsWith("/api")) {
    // Get client identifier (IP address or token if authenticated)
    const ip = request.ip || "anonymous"
    const key = `${ip}:${request.nextUrl.pathname}`
    const now = Date.now()

    // Initialize or reset if window has passed
    if (!rateLimitStore[key] || now > rateLimitStore[key].resetTime) {
      rateLimitStore[key] = {
        count: 1,
        resetTime: now + RATE_LIMIT_WINDOW_MS,
      }
    } else {
      // Increment count
      rateLimitStore[key].count++

      // Check if over limit
      if (rateLimitStore[key].count > RATE_LIMIT_MAX) {
        return new NextResponse(
          JSON.stringify({
            error: "Too many requests",
            message: "Rate limit exceeded. Please try again later.",
          }),
          {
            status: 429,
            headers: {
              "Content-Type": "application/json",
              "Retry-After": `${Math.ceil((rateLimitStore[key].resetTime - now) / 1000)}`,
            },
          },
        )
      }
    }

    // Add rate limit headers
    response.headers.set("X-RateLimit-Limit", RATE_LIMIT_MAX.toString())
    response.headers.set("X-RateLimit-Remaining", (RATE_LIMIT_MAX - rateLimitStore[key].count).toString())
    response.headers.set("X-RateLimit-Reset", Math.ceil(rateLimitStore[key].resetTime / 1000).toString())
  }

  return response
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     */
    "/((?!_next/static|_next/image|favicon.ico).*)",
  ],
}
