// 无感断点续学：所有半截内容都存在本机 localStorage
import { useEffect, useRef, useState } from 'react'

const PREFIX = 'fde_v2_'

export function readLocal<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

export function writeLocal(key: string, value: unknown) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value))
  } catch {
    // 存储满了就算了，不影响使用
  }
}

export function removeLocal(key: string) {
  localStorage.removeItem(PREFIX + key)
}

/** 像 useState 一样用，但会自动存到本机（防锁屏、杀后台丢内容） */
export function usePersistentState<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => readLocal<T>(key, initial))
  const keyRef = useRef(key)

  useEffect(() => {
    if (keyRef.current !== key) {
      keyRef.current = key
      setValue(readLocal<T>(key, initial))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  useEffect(() => {
    writeLocal(key, value)
  }, [key, value])

  return [value, setValue] as const
}
