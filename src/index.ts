import type { Feature } from '@auto-mas/plugin-sdk/server/features'
import type { TargetHost, Emulators } from '@auto-mas/plugin-sdk/server/targets'
import { managerCommand, NativeEmulator } from './shared/emulator-managers.ts'

const kind = 'modavd' as const
const driver = {
  label: 'ModAVD',
  discovery: { commands: ["tools/modavd.exe"], roots: ["ModAVD"] },
  requiresBooted: false,
  command: (command?: string) => managerCommand(kind, command),
  manager: (command: string, host: TargetHost) => new NativeEmulator(kind, managerCommand(kind, command), host),
}

export default function createFeature(): Feature {
  return { id: 'emulator-modavd', name: driver.label, description: '通过原生管理程序发现并管理'+driver.label+'实例', component: {
    inject: ['mas.emulators'], apply(ctx) {
      const emulators = ctx.get('mas.emulators') as Emulators
      ctx.effect(() => emulators.registerNative ? emulators.registerNative(kind, driver) : emulators.register(kind))
    },
  } }
}
