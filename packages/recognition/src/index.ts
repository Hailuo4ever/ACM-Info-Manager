import { fork, type ChildProcess } from 'node:child_process'
import type { InvoicePreview, InvoiceResult } from '@club/shared'

export type Mode = 'invoice' | 'payment' | 'preview'
export type Request = { fileId: string; mode: Mode }
export type Reply = InvoiceResult | InvoicePreview | null
const priorities = ['upload', 'interactive', 'background'] as const
type Priority = (typeof priorities)[number]
// Parse the IPC response at the server boundary before exposing or storing it.
export type Recognize = (request: Request & { priority: Priority }) => Promise<unknown>
type Task = { request: Request; resolve: (value: Reply) => void; reject: (error: Error) => void }

export function createRecognizer(uploads: string) {
  const waiting: Record<Priority, Task[]> = { upload: [], interactive: [], background: [] }
  let worker: ChildProcess | undefined
  let active: Task | undefined
  let timeout: NodeJS.Timeout | undefined
  let closed = false

  function finish(reply: Reply, error?: Error) {
    clearTimeout(timeout)
    if (error) active?.reject(error)
    else active?.resolve(reply)
    active = undefined
    queueMicrotask(dispatch)
  }
  function failed(child: ChildProcess) {
    // Late exit and send callbacks from a replaced process must not fail its successor.
    if (worker !== child) return
    worker = undefined
    child.kill('SIGKILL')
    finish(null, new TypeError('识别进程已中断'))
  }
  function start() {
    const child = fork(new URL('./worker.ts', import.meta.url), [uploads], {
      execArgv: ['--import', 'tsx'],
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    })
    child.once('error', () => failed(child))
    child.once('exit', () => failed(child))
    child.once('disconnect', () => failed(child))
    child.on('message', (reply: Reply) => {
      if (worker === child) finish(reply, reply === null ? new Error('解析失败') : undefined)
    })
    return child
  }
  function dispatch() {
    if (closed || active) return
    const priority = priorities.find((p) => waiting[p].length)
    if (!priority) return
    active = waiting[priority].shift()!
    try {
      const child = (worker ??= start())
      timeout = setTimeout(() => failed(child), 120_000)
      child.send(active.request, (error) => {
        if (error) failed(child)
      })
    } catch {
      if (worker) failed(worker)
      else finish(null, new TypeError('无法启动识别进程'))
    }
  }
  const recognize: Recognize = ({ priority, ...request }) =>
    new Promise((resolve, reject) => {
      if (closed) return reject(new TypeError('识别已关闭'))
      waiting[priority].push({ request, resolve, reject })
      dispatch()
    })
  async function close() {
    closed = true
    const error = new TypeError('识别已关闭')
    for (const queue of Object.values(waiting)) for (const task of queue.splice(0)) task.reject(error)
    finish(null, error)
    const child = worker
    worker = undefined
    if (child)
      await new Promise<void>((resolve) => {
        child.once('close', () => resolve())
        child.kill('SIGKILL')
      })
  }
  return { recognize, close }
}
