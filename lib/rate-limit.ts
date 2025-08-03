import { NextResponse } from "next/server"
import { logger } from "@/lib/logger"

interface RateLimitOptions {
  limit: number
  windowMs: number
  keyGenerator: (req: Request) => string
  message?: string
  statusCode?: number
  headers?: boolean
}

interface RateLimitRecord {
  count: number
  resetTime: number
}

// In-memory store for rate limiting
// In production, this should be replaced with Redis or similar
const rateLimitStore = new Map<string, RateLimitRecord>()

/**
 * Middleware for rate limiting API routes
 */
export function withRateLimit(handler: (req: Request, ...args: any[]) => Promise<Response>, options: RateLimitOptions) {
  const {
    limit,
    windowMs,
    keyGenerator,
    message = "Too many requests, please try again later.",
    statusCode = 429,
    headers = true,
  } = options

  return async (req: Request, ...args: any[]): Promise<Response> => {
    const key = keyGenerator(req)
    const now = Date.now()

    // Clean up expired entries periodically
    if (Math.random() < 0.01) {
      // 1% chance to clean up on each request
      for (const [storedKey, record] of rateLimitStore.entries()) {
        if (now > record.resetTime) {
          rateLimitStore.delete(storedKey)
        }
      }
    }

    // Get or create rate limit record
    let record = rateLimitStore.get(key)

    if (!record || now > record.resetTime) {
      record = {
        count: 0,
        resetTime: now + windowMs,
      }
    }

    // Increment count
    record.count++
    rateLimitStore.set(key, record)

    // Calculate remaining requests and time until reset
    const remaining = Math.max(0, limit - record.count)
    const reset = Math.ceil(record.resetTime / 1000) // in seconds

    // Create response headers
    const responseHeaders: HeadersInit = {}

    if (headers) {
      responseHeaders["X-RateLimit-Limit"] = limit.toString()
      responseHeaders["X-RateLimit-Remaining"] = remaining.toString()
      responseHeaders["X-RateLimit-Reset"] = reset.toString()
    }

    // Check if rate limit exceeded
    if (record.count > limit) {
      // Log rate limit exceeded
      logger.warn(`Rate limit exceeded for ${key}`, {
        key,
        limit,
        count: record.count,
        ip: req.headers.get("x-forwarded-for") || "unknown",
        url: req.url,
      })

      if (headers) {
        responseHeaders["Retry-After"] = Math.ceil((record.resetTime - now) / 1000).toString()
      }

      return NextResponse.json({ error: message }, { status: statusCode, headers: responseHeaders })
    }

    // Call the handler
    const response = await handler(req, ...args)

    // Add rate limit headers to the response
    if (headers) {
      const newResponse = NextResponse.json(await response.json(), {
        status: response.status,
        statusText: response.statusText,
      })

      Object.entries(responseHeaders).forEach(([key, value]) => {
        newResponse.headers.set(key, value)
      })

      return newResponse
    }

    return response
  }
}

/**
 * Check if a key is rate limited without incrementing the counter
 */
export function isRateLimited(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now()
  const record = rateLimitStore.get(key)

  if (!record || now > record.resetTime) {
    return false
  }

  return record.count >= limit
}

/**
 * Reset rate limit for a specific key
 */
export function resetRateLimit(key: string): void {
  rateLimitStore.delete(key)
}
