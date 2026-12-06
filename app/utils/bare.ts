import type { FunctionalComponent } from 'vue'

/** Renders only its default slot: stands in for a tooltip or menu wrapper (`<component :is>`)
 *  until the real one is worth mounting. The wrapper's props must not land on the child as
 *  attributes, so it inherits none. */
export const Bare: FunctionalComponent = (_, { slots }) => slots.default?.()
Bare.inheritAttrs = false
