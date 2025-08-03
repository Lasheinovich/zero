import { logger } from "@/lib/logger"

interface PerformanceMetric {
  name: string
  startTime: number
  endTime?: number
  duration?: number
  metadata?: Record<string, any>
}

interface PerformanceReport {
  metrics: PerformanceMetric[]
  averages: Record<string, number>
  slowest: Record<string, PerformanceMetric>
  fastest: Record<string, PerformanceMetric>
  counts: Record<string, number>
}

class PerformanceMonitor {
  private static instance: PerformanceMonitor
  private metrics: PerformanceMetric[] = []
  private activeMetrics: Map<string, PerformanceMetric> = new Map()
  private readonly MAX_METRICS = 1000

  private constructor() {}

  public static getInstance(): PerformanceMonitor {
    if (!PerformanceMonitor.instance) {
      PerformanceMonitor.instance = new PerformanceMonitor()
    }
    return PerformanceMonitor.instance
  }

  /**
   * Start measuring a performance metric
   */
  startMetric(name: string, metadata?: Record<string, any>): string {
    const id = `${name}-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`

    const metric: PerformanceMetric = {
      name,
      startTime: performance.now(),
      metadata,
    }

    this.activeMetrics.set(id, metric)

    return id
  }

  /**
   * End measuring a performance metric
   */
  endMetric(id: string, additionalMetadata?: Record<string, any>): PerformanceMetric | null {
    const metric = this.activeMetrics.get(id)

    if (!metric) {
      logger.warn(`Performance metric with ID ${id} not found`)
      return null
    }

    metric.endTime = performance.now()
    metric.duration = metric.endTime - metric.startTime

    // Merge additional metadata
    if (additionalMetadata) {
      metric.metadata = {
        ...metric.metadata,
        ...additionalMetadata,
      }
    }

    // Remove from active metrics
    this.activeMetrics.delete(id)

    // Add to completed metrics
    this.metrics.push(metric)

    // Trim metrics if needed
    if (this.metrics.length > this.MAX_METRICS) {
      this.metrics = this.metrics.slice(-this.MAX_METRICS)
    }

    // Log slow operations
    if (metric.duration > 1000) {
      // More than 1 second
      logger.warn(`Slow operation detected: ${metric.name}`, {
        duration: metric.duration,
        metadata: metric.metadata,
      })
    }

    return metric
  }

  /**
   * Measure a function execution time
   */
  async measure<T>(name: string, fn: () => Promise<T> | T, metadata?: Record<string, any>): Promise<T> {
    const id = this.startMetric(name, metadata)

    try {
      const result = await fn()
      this.endMetric(id)
      return result
    } catch (error) {
      this.endMetric(id, { error: error instanceof Error ? error.message : String(error) })
      throw error
    }
  }

  /**
   * Create a performance report
   */
  generateReport(): PerformanceReport {
    const metricsByName: Record<string, PerformanceMetric[]> = {}
    const averages: Record<string, number> = {}
    const slowest: Record<string, PerformanceMetric> = {}
    const fastest: Record<string, PerformanceMetric> = {}
    const counts: Record<string, number> = {}

    // Group metrics by name
    for (const metric of this.metrics) {
      if (!metric.duration) continue

      if (!metricsByName[metric.name]) {
        metricsByName[metric.name] = []
      }

      metricsByName[metric.name].push(metric)
    }

    // Calculate statistics
    for (const [name, metrics] of Object.entries(metricsByName)) {
      counts[name] = metrics.length

      // Calculate average
      const total = metrics.reduce((sum, metric) => sum + (metric.duration || 0), 0)
      averages[name] = total / metrics.length

      // Find slowest
      slowest[name] = metrics.reduce(
        (slowest, metric) => {
          return !slowest.duration || (metric.duration || 0) > slowest.duration! ? metric : slowest
        },
        { name, startTime: 0, duration: 0 },
      )

      // Find fastest
      fastest[name] = metrics.reduce(
        (fastest, metric) => {
          return !fastest.duration || (metric.duration || 0) < fastest.duration! ? metric : fastest
        },
        { name, startTime: 0, duration: Number.MAX_VALUE },
      )
    }

    return {
      metrics: this.metrics,
      averages,
      slowest,
      fastest,
      counts,
    }
  }

  /**
   * Clear all metrics
   */
  clearMetrics(): void {
    this.metrics = []
  }

  /**
   * Get active metrics
   */
  getActiveMetrics(): PerformanceMetric[] {
    return Array.from(this.activeMetrics.values())
  }
}

// Export singleton instance
export const performanceMonitor = PerformanceMonitor.getInstance()

/**
 * Decorator for measuring method performance
 */
export function measure(name?: string) {
  return (target: any, propertyKey: string, descriptor: PropertyDescriptor) => {
    const originalMethod = descriptor.value
    const metricName = name || `${target.constructor.name}.${propertyKey}`

    descriptor.value = async function (...args: any[]) {
      return performanceMonitor.measure(metricName, () => originalMethod.apply(this, args), {
        args: args.map((arg) => (typeof arg === "object" ? "[Object]" : arg)),
      })
    }

    return descriptor
  }
}
