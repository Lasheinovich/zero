import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { withRateLimit } from "@/lib/rate-limit"

export const POST = withRateLimit(
  async (request: Request) => {
    try {
      const { logs } = await request.json()

      if (!Array.isArray(logs) || logs.length === 0) {
        return NextResponse.json({ error: "Invalid logs data" }, { status: 400 })
      }

      // Process logs in batches to avoid exceeding database limits
      const batchSize = 50
      for (let i = 0; i < logs.length; i += batchSize) {
        const batch = logs.slice(i, i + batchSize)

        // Transform logs for database storage
        const dbLogs = batch.map((log) => ({
          level: log.level,
          message: log.message,
          context: log.context,
          user_id: log.userId,
          session_id: log.sessionId,
          request_id: log.requestId,
          url: log.url,
          method: log.method,
          status_code: log.statusCode,
          duration: log.duration,
          timestamp: log.timestamp,
          client_info: {
            user_agent: request.headers.get("user-agent"),
            ip: request.headers.get("x-forwarded-for") || "unknown",
          },
        }))

        // Store logs in database
        await db.from("logs").insert(dbLogs)
      }

      return NextResponse.json({ success: true, count: logs.length })
    } catch (error) {
      console.error("Error storing logs:", error)

      return NextResponse.json({ error: "Failed to store logs" }, { status: 500 })
    }
  },
  {
    limit: 20,
    windowMs: 60 * 1000, // 1 minute
    keyGenerator: (req) => req.headers.get("x-forwarded-for") || "anonymous",
  },
)
