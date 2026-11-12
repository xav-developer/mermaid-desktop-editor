import { reactive } from 'vue'

export type DialogKind = 'about' | 'shortcuts' | 'export' | 'recovery' | 'settings' | 'gallery' | null

export interface Toast {
  id: number
  text: string
  kind: 'info' | 'error' | 'success'
}

export interface UiState {
  dialog: DialogKind
  conflictDocId: string | null
  toasts: Toast[]
  statusMessage: string | null
  busy: boolean
}

export function createUiStore(): {
  state: UiState
  openDialog: (dialog: Exclude<DialogKind, null>) => void
  closeDialog: () => void
  openConflict: (docId: string) => void
  closeConflict: () => void
  toast: (text: string, kind?: Toast['kind']) => void
  dismissToast: (id: number) => void
  setStatus: (message: string | null) => void
} {
  const state = reactive<UiState>({
    dialog: null,
    conflictDocId: null,
    toasts: [],
    statusMessage: null,
    busy: false
  })

  let toastId = 0
  const timers = new Map<number, ReturnType<typeof setTimeout>>()

  return {
    state,
    openDialog: (dialog) => {
      state.dialog = dialog
    },
    closeDialog: () => {
      state.dialog = null
    },
    openConflict: (docId) => {
      state.conflictDocId = docId
    },
    closeConflict: () => {
      state.conflictDocId = null
    },
    toast: (text, kind = 'info') => {
      toastId += 1
      const id = toastId
      state.toasts.push({ id, text, kind })
      timers.set(
        id,
        setTimeout(
          () => {
            state.toasts = state.toasts.filter((toast) => toast.id !== id)
            timers.delete(id)
          },
          kind === 'error' ? 8000 : 4000
        )
      )
    },
    dismissToast: (id) => {
      const timer = timers.get(id)
      if (timer) clearTimeout(timer)
      timers.delete(id)
      state.toasts = state.toasts.filter((toast) => toast.id !== id)
    },
    setStatus: (message) => {
      state.statusMessage = message
    }
  }
}

let store: ReturnType<typeof createUiStore> | null = null

export function useUiStore(): ReturnType<typeof createUiStore> {
  if (!store) store = createUiStore()
  return store
}
