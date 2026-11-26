/** «Something went wrong», with the one action that helps: shared by the board, Triage and the cycles. */

export function ErrorNotice({
  message,
  action,
}: {
  readonly message: string
  readonly action?: { readonly label: string; readonly run: () => void }
}) {
  return (
    <div class="notice err" role="alert">
      <div class="head">Something went wrong</div>
      <p>{message}</p>
      {action === undefined ? null : (
        <div class="acts">
          <button type="button" class="btn sm" onClick={action.run}>
            {action.label}
          </button>
        </div>
      )}
    </div>
  )
}
