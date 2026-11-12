import { StateEffect, StateField, EditorState, Transaction } from '@codemirror/state'
import { invertedEffects } from '@codemirror/commands'

// Identity живёт только в runtime. Public effects связывают native Undo с structural checkpoints.
export type HistoryToken = object
const tokenEffect = StateEffect.define<HistoryToken>()
export const historyToken = StateField.define<HistoryToken>({
  create: () => ({}),
  update: (value, transaction) => {
    for (const effect of transaction.effects) if (effect.is(tokenEffect)) value = effect.value
    return value
  }
})
export const historyTokens = [
  historyToken,
  EditorState.transactionExtender.of((transaction) =>
    transaction.docChanged &&
    transaction.annotation(Transaction.addToHistory) !== false &&
    !transaction.isUserEvent('undo') &&
    !transaction.isUserEvent('redo')
      ? { effects: tokenEffect.of({}) }
      : null
  ),
  invertedEffects.of((transaction) =>
    transaction.effects.some((effect) => effect.is(tokenEffect))
      ? [tokenEffect.of(transaction.startState.field(historyToken))]
      : []
  )
]
