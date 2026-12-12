import { useState } from 'react'

const prefix = 'leaf:task:'
type Task = { id: string; text: string; done: boolean }

function readTasks(): Task[] {
  const tasks: Task[] = []
  const store = window.localStorage
  for (let index = 0; index < store.length; index++) {
    const key = store.key(index)
    if (!key?.startsWith(prefix)) continue
    try {
      const item = JSON.parse(store.getItem(key) ?? 'null')
      if (typeof item?.text === 'string' && typeof item.done === 'boolean') {
        tasks.push({ id: key, text: item.text, done: item.done })
      }
    } catch {
      // Ignore one malformed task without hiding valid tasks.
    }
  }
  return tasks
}

export function Tasks() {
  const [tasks, setTasks] = useState<Task[]>(readTasks)
  const [text, setText] = useState('')
  const [error, setError] = useState('')

  function save(task: Task) {
    try {
      window.localStorage.setItem(task.id, JSON.stringify({ text: task.text, done: task.done }))
      setTasks(readTasks())
      setError('')
      return true
    } catch {
      setError('待办保存失败，请检查本机存储空间后重试。')
      return false
    }
  }

  function row(task: Task) {
    return <li key={task.id}><label className="task-row bg-card rounded-theme">
      <input type="checkbox" checked={task.done} onChange={e => save({ ...task, done: e.currentTarget.checked })} />
      {task.done ? <del className="text-muted-foreground">{task.text}</del> : task.text}
    </label></li>
  }
  const completed = tasks.filter(task => task.done)
  return <section aria-label="待办列表">
    <form className="task-form" onSubmit={e => {
      e.preventDefault()
      if (text.trim() && save({ id: prefix + crypto.randomUUID(), text: text.trim(), done: false })) setText('')
    }}>
      <input aria-label="新待办" placeholder="新待办" value={text} onChange={e => setText(e.target.value)} />
      <button disabled={!text.trim()}>添加</button>
    </form>
    {error && <p role="alert">{error}</p>}
    <details><summary>已完成（{completed.length}）</summary><ul>{completed.map(row)}</ul></details>
    <ul>{tasks.filter(task => !task.done).map(row)}</ul>
  </section>
}
