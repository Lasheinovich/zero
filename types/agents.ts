export type AgentType = "assistant" | "researcher" | "coder" | "teacher" | "custom"

export interface AgentTask {
  agentId: string
  prompt: string
  options?: Record<string, any>
}

export interface AgentResult {
  result: string | Record<string, any>
  metadata: {
    type: string
    timestamp: string
    [key: string]: any
  }
}

export interface DecisionNode {
  id: string
  type: "task" | "decision" | "api" | "transform"
  action: "generate-text" | "execute-agent" | "api-call" | "transform-data"
  config?: Record<string, any>
  next?: string
  paths?: Record<string, string>
}

export interface DecisionTree {
  id: string
  prompt: string
  rootNode: string
  nodes: Record<string, DecisionNode>
  createdAt: string
  metadata: Record<string, any>
  execute: (input: string, context?: Record<string, any>) => Promise<any>
}
