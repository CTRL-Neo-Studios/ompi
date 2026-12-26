/** An empty window removes the exact override, revealing any inherited rule. */
export interface ModelWindow {
  contextWindow?: number
  maxContextWindow?: number
}

/** Only window fields leave the host. The revision binds a save to this file and model. */
export interface ModelOverride {
  provider: string
  modelId: string
  file: string
  revision: string
  exact: ModelWindow
  /** Matching wildcard fields, layered in file order; not the model's catalog tiers. */
  inherited: ModelWindow
  rules: string[]
  ceiling?: number
  readOnly?: string
}
