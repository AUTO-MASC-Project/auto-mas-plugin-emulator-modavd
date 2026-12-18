import type { Environment } from '@auto-mas/plugin-sdk/server/environment'
import type { Feature } from '@auto-mas/plugin-sdk/server/features'
import { modavdDriver } from './lib/modavd.ts'

export default function createFeature(): Feature {
  return { id: 'emulator-modavd', name: modavdDriver.label, description: '通过 ModAVD 命令行发现并管理 ModAVD 实例', component: {
    inject: ['mas.environment'], apply(ctx) {
      const environment = ctx.get('mas.environment') as Environment
      ctx.effect(() => environment.emulators.registerDriver('modavd', modavdDriver))
    },
  } }
}
