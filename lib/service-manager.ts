import { captureError } from "@/lib/error-tracking"
import { performHealthCheck } from "@/lib/health-check"

interface ServiceConfig {
  name: string
  healthCheckInterval: number // in milliseconds
  maxRetries: number
  retryDelay: number // in milliseconds
  criticalService: boolean
  restartStrategy: "immediate" | "exponential-backoff" | "manual"
  dependencies?: string[]
  onHealthCheck?: () => Promise<boolean>
  onRestart?: () => Promise<void>
}

interface ServiceStatus {
  isRunning: boolean
  lastHealthCheck: Date | null
  healthCheckStatus: "healthy" | "degraded" | "unhealthy" | "unknown"
  failedHealthChecks: number
  restartAttempts: number
  lastRestartAttempt: Date | null
  lastError: Error | null
}

class ServiceManager {
  private services: Map<
    string,
    {
      config: ServiceConfig
      status: ServiceStatus
      healthCheckTimer?: NodeJS.Timeout
    }
  > = new Map()

  constructor() {
    // Start monitoring system health periodically
    setInterval(this.monitorSystemHealth.bind(this), 60000) // Check every minute
  }

  /**
   * Registers a service for monitoring and self-healing
   */
  registerService(config: ServiceConfig): void {
    if (this.services.has(config.name)) {
      console.warn(`Service ${config.name} is already registered`)
      return
    }

    const status: ServiceStatus = {
      isRunning: true, // Assume services start in running state
      lastHealthCheck: null,
      healthCheckStatus: "unknown",
      failedHealthChecks: 0,
      restartAttempts: 0,
      lastRestartAttempt: null,
      lastError: null,
    }

    this.services.set(config.name, { config, status })

    // Start health check timer
    this.startHealthCheck(config.name)

    console.log(`Service ${config.name} registered for monitoring`)
  }

  /**
   * Starts the health check timer for a service
   */
  private startHealthCheck(serviceName: string): void {
    const service = this.services.get(serviceName)
    if (!service) return

    // Clear any existing timer
    if (service.healthCheckTimer) {
      clearInterval(service.healthCheckTimer)
    }

    // Set up new timer
    service.healthCheckTimer = setInterval(
      () => this.checkServiceHealth(serviceName),
      service.config.healthCheckInterval,
    )
  }

  /**
   * Checks the health of a specific service
   */
  private async checkServiceHealth(serviceName: string): Promise<void> {
    const service = this.services.get(serviceName)
    if (!service) return

    try {
      let isHealthy = true

      // If service has a custom health check, use it
      if (service.config.onHealthCheck) {
        isHealthy = await service.config.onHealthCheck()
      } else {
        // Otherwise use the global health check
        const health = await performHealthCheck()
        isHealthy = health.services[serviceName]?.status === "healthy"
      }

      // Update service status
      service.status.lastHealthCheck = new Date()
      service.status.healthCheckStatus = isHealthy ? "healthy" : "unhealthy"

      if (isHealthy) {
        // Reset failure counters on success
        service.status.failedHealthChecks = 0
      } else {
        // Increment failure counter
        service.status.failedHealthChecks++

        console.warn(
          `Service ${serviceName} failed health check (${service.status.failedHealthChecks}/${service.config.maxRetries})`,
        )

        // Attempt restart if max retries exceeded
        if (service.status.failedHealthChecks >= service.config.maxRetries) {
          this.restartService(serviceName)
        }
      }
    } catch (error) {
      // Handle errors in the health check itself
      service.status.lastError = error instanceof Error ? error : new Error(String(error))
      service.status.failedHealthChecks++

      captureError(service.status.lastError, undefined, {
        component: "ServiceManager",
        serviceName,
        operation: "healthCheck",
        severity: service.config.criticalService ? "high" : "medium",
      })

      console.error(`Error checking health of service ${serviceName}:`, error)
    }
  }

  /**
   * Attempts to restart a service
   */
  private async restartService(serviceName: string): Promise<void> {
    const service = this.services.get(serviceName)
    if (!service) return

    service.status.restartAttempts++
    service.status.lastRestartAttempt = new Date()

    console.log(`Attempting to restart service ${serviceName} (attempt ${service.status.restartAttempts})`)

    try {
      // If service has a custom restart handler, use it
      if (service.config.onRestart) {
        await service.config.onRestart()
      } else {
        // Default restart logic - simulate service restart
        await new Promise((resolve) => setTimeout(resolve, 500))
      }

      // Reset failure counter after successful restart
      service.status.failedHealthChecks = 0
      service.status.isRunning = true

      console.log(`Service ${serviceName} restarted successfully`)
    } catch (error) {
      service.status.lastError = error instanceof Error ? error : new Error(String(error))
      service.status.isRunning = false

      captureError(service.status.lastError, undefined, {
        component: "ServiceManager",
        serviceName,
        operation: "restart",
        severity: service.config.criticalService ? "critical" : "high",
      })

      console.error(`Failed to restart service ${serviceName}:`, error)

      // If this is a critical service, alert administrators
      if (service.config.criticalService) {
        this.alertCriticalServiceFailure(serviceName, service.status.lastError)
      }
    }
  }

  /**
   * Alerts administrators about critical service failures
   */
  private alertCriticalServiceFailure(serviceName: string, error: Error): void {
    // In a real implementation, this would send alerts via email, SMS, etc.
    console.error(`CRITICAL SERVICE FAILURE: ${serviceName}`, error)

    // Log to error tracking with highest severity
    captureError(error, undefined, {
      component: "ServiceManager",
      serviceName,
      operation: "criticalFailure",
      severity: "critical",
    })
  }

  /**
   * Periodically monitors overall system health
   */
  private async monitorSystemHealth(): Promise<void> {
    try {
      const health = await performHealthCheck()

      // If system is unhealthy, check which services need attention
      if (health.status !== "healthy") {
        console.warn(`System health is ${health.status}. Checking services...`)

        // Check each service
        for (const [serviceName, serviceHealth] of Object.entries(health.services)) {
          if (serviceHealth.status !== "healthy") {
            const service = this.services.get(serviceName)
            if (service) {
              // Force an immediate health check
              this.checkServiceHealth(serviceName)
            }
          }
        }
      }
    } catch (error) {
      console.error("Error monitoring system health:", error)
      captureError(error instanceof Error ? error : new Error(String(error)), undefined, {
        component: "ServiceManager",
        operation: "monitorSystemHealth",
        severity: "high",
      })
    }
  }

  /**
   * Gets the status of all registered services
   */
  getServicesStatus(): Record<
    string,
    {
      config: Omit<ServiceConfig, "onHealthCheck" | "onRestart">
      status: ServiceStatus
    }
  > {
    const result: Record<string, any> = {}

    for (const [name, service] of this.services.entries()) {
      // Omit function properties from the config
      const { onHealthCheck, onRestart, ...configWithoutFunctions } = service.config

      result[name] = {
        config: configWithoutFunctions,
        status: service.status,
      }
    }

    return result
  }

  /**
   * Gets the status of a specific service
   */
  getServiceStatus(serviceName: string): {
    config: Omit<ServiceConfig, "onHealthCheck" | "onRestart">
    status: ServiceStatus
  } | null {
    const service = this.services.get(serviceName)
    if (!service) return null

    // Omit function properties from the config
    const { onHealthCheck, onRestart, ...configWithoutFunctions } = service.config

    return {
      config: configWithoutFunctions,
      status: service.status,
    }
  }

  /**
   * Manually triggers a health check for a service
   */
  triggerHealthCheck(serviceName: string): Promise<void> {
    return this.checkServiceHealth(serviceName)
  }

  /**
   * Manually triggers a service restart
   */
  triggerRestart(serviceName: string): Promise<void> {
    return this.restartService(serviceName)
  }
}

// Create a singleton instance
export const serviceManager = new ServiceManager()

// Register core services
serviceManager.registerService({
  name: "database",
  healthCheckInterval: 300000, // 5 minutes
  maxRetries: 3,
  retryDelay: 5000,
  criticalService: true,
  restartStrategy: "exponential-backoff",
})

serviceManager.registerService({
  name: "ai",
  healthCheckInterval: 180000, // 3 minutes
  maxRetries: 5,
  retryDelay: 3000,
  criticalService: false,
  restartStrategy: "immediate",
})

serviceManager.registerService({
  name: "auth",
  healthCheckInterval: 240000, // 4 minutes
  maxRetries: 3,
  retryDelay: 5000,
  criticalService: true,
  restartStrategy: "immediate",
})

serviceManager.registerService({
  name: "storage",
  healthCheckInterval: 360000, // 6 minutes
  maxRetries: 3,
  retryDelay: 5000,
  criticalService: false,
  restartStrategy: "exponential-backoff",
})
