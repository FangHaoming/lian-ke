<script>
  import ConfirmDialog from './confirm-dialog.svelte'
  import LogReportDialog from './log-report-dialog.svelte'
  import { confirmDialog, finishConfirm } from '../lib/confirm-dialog.js'
  import {
    closeLogReportDialog,
    logReportDialog,
    submitLogReportDialog,
  } from '../lib/log-report-dialog.js'
</script>

<ConfirmDialog
  open={$confirmDialog.open}
  title={$confirmDialog.title}
  confirmText={$confirmDialog.confirmText}
  cancelText={$confirmDialog.cancelText}
  destructive={$confirmDialog.destructive}
  on:confirm={() => finishConfirm({ confirmed: true })}
  on:cancel={() => finishConfirm({ confirmed: false })}
>
  {#if $confirmDialog.children}
    <svelte:component this={$confirmDialog.children} {...$confirmDialog.childrenProps} />
  {/if}
</ConfirmDialog>

<LogReportDialog
  open={$logReportDialog.open}
  busy={$logReportDialog.busy}
  error={$logReportDialog.error}
  reportCode={$logReportDialog.reportCode}
  lastReportCode={$logReportDialog.lastReportCode}
  on:submit={(event) => submitLogReportDialog(event.detail.message)}
  on:close={closeLogReportDialog}
/>
