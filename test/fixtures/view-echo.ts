// A plugin's extension as a Creator Mode view talks to it (plans/W24-creator-mode.md §3.4), for
// the contract test: it answers `ompi.call`s on the shared bus, and `/echo-send` sends its view a
// message and asks for it to open.
interface Call { name: string, data: unknown, reply(v: unknown): void, fail(e: string): void }
interface Api {
  events: { on(channel: string, f: (m: Call) => void): void, emit(channel: string, data: unknown): void }
  registerCommand(name: string, o: { description: string, handler(): Promise<void> }): void
}

export default function viewEcho(pi: Api): void {
  pi.events.on('ompi:call:echo', ({ name, data, reply, fail }) => (name === 'fail' ? fail('nope') : reply({ name, data })))
  pi.registerCommand('echo-send', {
    description: 'test',
    handler: async () => pi.events.emit('ompi:view', { plugin: 'echo', data: { n: 1 }, open: 'main' }),
  })
}
