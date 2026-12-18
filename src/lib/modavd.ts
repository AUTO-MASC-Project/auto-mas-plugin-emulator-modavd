import { dirname, isAbsolute, win32 } from 'node:path'
import {
  instanceIndex, prepareManagedInstance,
  type EmulatorDriver, type EmulatorInstance, type EmulatorProfile, type EnvironmentHost, type InstanceControl,
} from '@auto-mas/plugin-sdk/server/environment'

type CommandHost = Pick<EnvironmentHost, 'command'>

function integer(value: unknown, maximum = 2147483647) {
  const number = Number(value)
  if (Number.isSafeInteger(number) && number > 0 && number <= maximum) return number
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function adbAddress(value: unknown) {
  return typeof value === 'string' && /^(?:emulator-\d+|(?:127\.0\.0\.1|localhost|\[::1\]):\d{1,5})$/u.test(value) ? value : undefined
}

export function modavdCommand(command: string | undefined) {
  if (!command || !isAbsolute(command) || win32.basename(command).toLowerCase() !== 'modavd.exe') throw new Error('请选择 modavd.exe 的绝对路径')
  return command
}

function modInstance(raw: unknown, connection: Record<string, unknown>): EmulatorInstance {
  const item = object(raw)
  const index = instanceIndex(item.index)
  if (index === undefined || typeof item.running !== 'boolean') throw new Error('ModAVD 未返回有效的实例信息')
  const adbPath = typeof connection.adb_exe === 'string' && win32.isAbsolute(connection.adb_exe) ? connection.adb_exe : undefined
  return { index, name: typeof item.name === 'string' && item.name ? item.name : `实例 ${index}`,
    running: item.running, booted: item.booted === true, pid: integer(item.pid), startedAt: typeof item.started_at === 'string' ? item.started_at : undefined,
    address: adbAddress(item.serial) ?? adbAddress(item.adb_address), adbPath,
    adbServerPort: integer(connection.script_adb_server_port, 65535) ?? integer(connection.adb_server_port, 65535),
    version: typeof connection.version === 'string' ? connection.version : undefined }
}

export function parseModInstances(raw: unknown) {
  const data = object(raw)
  if (!Array.isArray(data.instances)) throw new Error('ModAVD 未返回实例列表')
  return data.instances.map(item => modInstance(item, data))
}

async function runMod(host: CommandHost, command: string, args: string[], signal: AbortSignal, timeout = 8000) {
  // Passing the root explicitly also prevents MODAVD_ROOT from selecting a different installation.
  const folder = dirname(command)
  const root = win32.basename(folder).toLowerCase() === 'tools' ? dirname(folder) : folder
  const result = await host.command(command, ['--root', root, '--json', ...args], signal, { timeout })
  let envelope: Record<string, unknown>
  try { envelope = object(JSON.parse(result.stdout.replace(/^\uFEFF/u, ''))) }
  catch { throw new Error(`ModAVD ${args[0]} 未返回有效结果，请检查包内版本`) }
  if (result.code || envelope.ok !== true) {
    const error = object(envelope.error)
    throw new Error(`ModAVD ${args[0]} 失败${typeof error.message === 'string' ? `：${error.message.slice(0, 240)}` : ''}`)
  }
  return envelope.data
}

async function list(host: CommandHost, command: string, signal: AbortSignal) {
  return parseModInstances(await runMod(host, command, ['list'], signal))
}

async function status(host: CommandHost, command: string, index: string, signal: AbortSignal) {
  const instance = (await list(host, command, signal)).find(item => item.index === index)
  if (!instance) throw new Error(`模拟器实例 ${index} 不存在`)
  return instance
}

function connection(instance: EmulatorInstance) {
  if (!instance.adbServerPort || !instance.adbPath) throw new Error('ModAVD 未报告私有 ADB 服务，请检查组件与 CLI 版本')
  return instance.address ? { address: instance.address, adbPath: instance.adbPath, adbServerPort: instance.adbServerPort } : undefined
}

function seconds(profile: EmulatorProfile) {
  return Number.isInteger(profile.timeoutSeconds) ? Math.max(1, Math.min(300, profile.timeoutSeconds)) : 90
}

function start(host: CommandHost, command: string, profile: EmulatorProfile, index: string, signal: AbortSignal) {
  const wait = seconds(profile)
  return runMod(host, command, ['start', index, profile.options?.window === true ? '--window' : '--headless', '--timeout', String(wait)],
    signal, (wait + 10) * 1000)
}

function control(host: CommandHost, command: string, profile: EmulatorProfile): InstanceControl {
  return {
    // `start` waits until ModAVD reports the instance as booted.
    requiresBooted: false,
    status: (index, signal) => status(host, command, index, signal),
    start: (index, signal) => start(host, command, profile, index, signal),
    stop: (index, signal) => runMod(host, command, ['stop', index], signal, 35000),
    connection: async instance => connection(instance),
  }
}

const settings = [['memory', '--memory', ['3G', '4G', '5G', '6G'], '6G', '内存'], ['cpu', '--cpu', ['2', '4', '6'], '4', 'CPU 核数'],
  ['fps', '--fps', ['30', '60'], '30', '帧率'], ['resolution', '--resolution', ['720', '1080'], '720', '分辨率']] as const

export const modavdDriver: EmulatorDriver = {
  label: 'ModAVD',
  commandField: { label: 'ModAVD 命令行', hint: '选择整包 tools 目录的 modavd.exe。' },
  command: modavdCommand,
  fields: [{ key: 'window', label: '以窗口模式启动', kind: 'boolean', default: false }],
  discovery: { commands: ['tools/modavd.exe'], roots: ['ModAVD'], keywords: ['ModAVD'] },
  list: (command, host, signal) => list(host, command, signal),
  prepare: context => prepareManagedInstance(context, control(context.host, context.command, context.profile)),
  connection: async ({ instance }) => connection(instance),
  maintenance: {
    actions: [
      { id: 'start', label: '启动', target: 'instance' },
      { id: 'stop', label: '关闭实例', target: 'instance' },
      { id: 'hide', label: '隐藏窗口', target: 'instance' },
      { id: 'show', label: '显示窗口', target: 'instance' },
      { id: 'delete', label: '删除实例', target: 'instance', confirm: '删除会移除已关机实例的游戏和本地数据。', removesInstance: true },
      { id: 'check', label: '检查主机', target: 'manager', readonly: true, showResult: true },
      { id: 'components', label: '组件状态', target: 'manager', readonly: true, showResult: true },
    ],
    settings: [{ key: 'title', label: '实例名称' },
      ...settings.map(([key, , choices, initial, label]) => ({ key, label, kind: 'select' as const, default: initial, options: choices.map(value => ({ label: value, value })) }))],
    create: true,
    installApk: true,
    async operate({ action, index, input, command, profile, host, signal }) {
      if (action === 'check') return runMod(host, command, ['check'], signal)
      if (action === 'components') return runMod(host, command, ['components', 'status'], signal)
      if (action !== 'create' && index === undefined) throw new Error('请选择 ModAVD 实例')
      if (action === 'start') return start(host, command, profile, index!, signal)
      if (action === 'stop') return runMod(host, command, ['stop', index!], signal, 35000)
      if (action === 'hide' || action === 'show') return runMod(host, command, ['window', index!, action], signal)
      if (action === 'install') {
        if (typeof input.apk !== 'string' || !isAbsolute(input.apk) || !/\.apk$/iu.test(input.apk)) throw new Error('请输入 APK 文件的绝对路径')
        return runMod(host, command, ['install', index!, input.apk], signal, 120000)
      }
      if (action === 'delete') {
        if (input.confirmed !== true) throw new Error('请确认删除该 ModAVD 实例及其数据')
        if ((await status(host, command, index!, signal)).running) throw new Error('请先关闭 ModAVD 实例')
        return runMod(host, command, ['delete', index!, '--yes'], signal, 120000)
      }
      if (action !== 'create' && action !== 'set') throw new Error('不支持的 ModAVD 实例操作')
      const args = action === 'set' ? ['set', index!] : ['create', ...(index === undefined ? [] : ['--index', index])]
      if (typeof input.title === 'string' && input.title.trim()) args.push('--title', input.title.trim())
      for (const [key, flag, choices] of settings) {
        if (input[key] === undefined || input[key] === '') continue
        const value = String(input[key])
        if (!(choices as readonly string[]).includes(value)) throw new Error(`ModAVD 设置 ${key} 无效`)
        args.push(flag, value)
      }
      return runMod(host, command, args, signal, action === 'create' ? 1220000 : 30000)
    },
  },
}
