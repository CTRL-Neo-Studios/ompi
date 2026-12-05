// The session a part of the transcript belongs to, for components deep in a message (a task
// call's agents) that would otherwise need it handed down through every level.
import type { InjectionKey } from 'vue'
import type { Session } from './useSession'

const KEY: InjectionKey<Session> = Symbol('session')
export const provideSession = (s: Session) => provide(KEY, s)
export const useSessionHere = () => inject(KEY, undefined)
