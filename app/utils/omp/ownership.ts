import type { OwnershipBlock } from './types'

/** Unlike a startup failure this can be shown with a complete, read-only transcript. */
export class OwnershipError extends Error {
  constructor(readonly block: OwnershipBlock, suffix = '') {
    super(block.message + suffix)
  }
}
