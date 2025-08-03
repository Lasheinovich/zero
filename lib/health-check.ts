import { db } from "@/lib/db"
import { logger } from "@/lib/logger"

export type HealthStatus = "healthy" | "degraded" | "unhealthy"

export interface HealthCheckResult {
  status: HealthStatus
  timestamp: string
  version: string
  buildId: string
  checks: Record<
    string,
    {
      status: HealthStatus
      message?: string
      latency?: number
    }
  >
}

/**
 * Performs a comprehensive health check of the system
 */
export async function performHealthCheck(): Promise<HealthCheckResult> {
  const startTime = Date.now()
  const checks: HealthCheckResult["checks"] = {}
  let overallStatus: HealthStatus = "healthy"

  // Check database connection
  try {
    const dbStartTime = Date.now()
    const { data, error } = await db.from("health_checks").select("id").limit(1)
    const dbLatency = Date.now() - dbStartTime

    if (error) {
      checks.database = {
        status: "unhealthy",
        message: error.message,
        latency: dbLatency,
      }
      overallStatus = "unhealthy"
    } else {
      checks.database = {
        status: "healthy",
        latency: dbLatency,
      }
    }
  } catch (error) {
    checks.database = {
      status: "unhealthy",
      message: error instanceof Error ? error.message : String(error),
    }
    overallStatus = "unhealthy"
  }

  // Check external API connections (e.g., OpenAI)
  try {
    const apiStartTime = Date.now()
    const response = await fetch("https://api.openai.com/v1/models", {
      method: "GET",
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        "Content-Type": "application/json",
      },
      next: { revalidate: 0 }, // Skip cache
    })
    const apiLatency = Date.now() - apiStartTime

    if (response.ok) {
      checks.openai = {
        status: "healthy",
        latency: apiLatency,
      }
    } else {
      const data = await response.json()
      checks.openai = {
        status: "degraded",
        message: data.error?.message || `HTTP ${response.status}`,
        latency: apiLatency,
      }

      if (overallStatus === "healthy") {
        overallStatus = "degraded"
      }
    }
  } catch (error) {
    checks.openai = {
      status: "unhealthy",
      message: error instanceof Error ? error.message : String(error),
    }

    if (overallStatus === "healthy") {
      overallStatus = "degraded"
    }
  }

  // Check memory usage
  try {
    if (typeof process !== "undefined") {
      const memoryUsage = process.memoryUsage()
      const memoryUsedMB = Math.round(memoryUsage.heapUsed / 1024 / 1024)
      const memoryTotalMB = Math.round(memoryUsage.heapTotal / 1024 / 1024)
      const memoryPercentage = Math.round((memoryUsage.heapUsed / memoryUsage.heapTotal) * 100)

      checks.memory = {
        status: memoryPercentage > 90 ? "degraded" : "healthy",
        message: `${memoryUsedMB}MB / ${memoryTotalMB}MB (${memoryPercentage}%)`,
      }

      if (memoryPercentage > 90 && overallStatus === "healthy") {
        overallStatus = "degraded"
      }
    }
  } catch (error) {
    // Memory check is non-critical
    checks.memory = {
      status: "degraded",
      message: error instanceof Error ? error.message : String(error),
    }
  }

  // Record health check result
  const result: HealthCheckResult = {
    status: overallStatus,
    timestamp: new Date().toISOString(),
    version: process.env.APP_VERSION || "unknown",
    buildId: process.env.BUILD_ID || "development",
    checks,
  }

  // Log health check result
  logger.info(`Health check completed: ${overallStatus}`, {
    healthCheck: result,
    duration: Date.now() - startTime,
  })

  // Store health check result in database for monitoring
  try {
    await db.from("health_checks").insert({
      status: overallStatus,
      checks: result.checks,
      timestamp: result.timestamp,
    })
  } catch (error) {
    logger.error("Failed to store health check result", { error })
  }

  return result
}

/**
 * Schedules regular health checks
 */
export function scheduleHealthChecks(intervalMinutes = 5): () => void {
  // Only run in server environment
  if (typeof window !== "undefined") {
    return () => {}
  }

  const interval = setInterval(
    async () => {
      try {
        await performHealthCheck()
      } catch (error) {
        logger.error("Scheduled health check failed", { error })
      }
    },
    intervalMinutes * 60 * 1000,
  )

  // Return cleanup function
  return () => clearInterval(interval)
}
